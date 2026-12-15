import type { DatabaseFormulaValue } from "../../types";
import {
  findFormulaFunction,
  toCondition,
  type FormulaScope,
} from "./functions";
import type { FormulaContext, FormulaNode } from "./types";
import {
  emptyValue,
  fail,
  fromInput,
  FormulaRuntimeError,
  maxFormulaSteps,
  numberValue,
  textValue,
  toDateValue,
  toScalar,
  valueToText,
  type FormulaValue,
} from "./values";

/** The deepest tree the calculator follows. */
const maxEvaluationDepth = 1000;

const bool = (value: boolean): FormulaValue => ({ kind: "boolean", value });

function sameKind(a: FormulaValue, b: FormulaValue, operator: string) {
  if (a.kind !== b.kind) {
    fail(`Cannot compare ${a.kind} with ${b.kind} using ${operator}`);
  }
}

function equals(a: FormulaValue, b: FormulaValue, operator: string): boolean {
  if (a.kind === "empty" || b.kind === "empty") {
    return a.kind === b.kind;
  }
  sameKind(a, b, operator);
  if (a.kind === "date" && b.kind === "date") {
    return a.ms === b.ms && a.endMs === b.endMs;
  }
  return (a as { value: unknown }).value === (b as { value: unknown }).value;
}

function order(a: FormulaValue, b: FormulaValue, operator: string): number {
  sameKind(a, b, operator);
  if (a.kind === "number" && b.kind === "number") {
    return a.value - b.value;
  }
  if (a.kind === "text" && b.kind === "text") {
    return a.value < b.value ? -1 : a.value > b.value ? 1 : 0;
  }
  if (a.kind === "date" && b.kind === "date") {
    return a.ms - b.ms;
  }
  return fail(`${operator} cannot compare ${a.kind} values`);
}

function arithmetic(
  operator: string,
  a: FormulaValue,
  b: FormulaValue
): FormulaValue {
  const bad = (value: FormulaValue) =>
    value.kind !== "number" && value.kind !== "empty";
  if (bad(a) || bad(b)) {
    return fail(`Operator ${operator} expects numbers`);
  }
  if (a.kind !== "number" || b.kind !== "number") {
    return emptyValue;
  }
  const [x, y] = [a.value, b.value];
  switch (operator) {
    case "-":
      return numberValue(x - y);
    case "*":
      return numberValue(x * y);
    case "/":
      return y === 0 ? fail("Division by zero") : numberValue(x / y);
    case "%":
      return y === 0 ? fail("Division by zero") : numberValue(x % y);
    default:
      return numberValue(Math.pow(x, y));
  }
}

/** Calculates a tree against the values of one row. */
class Evaluator {
  /** The number of nodes calculated so far. */
  private steps = 0;
  /** The items the list functions being calculated are at, innermost last. */
  private readonly scopes: FormulaScope[] = [];

  constructor(private readonly context: FormulaContext) {}

  evaluate(node: FormulaNode, depth = 0): FormulaValue {
    if (depth > maxEvaluationDepth) {
      return fail("Formula is too deep to calculate");
    }
    this.steps++;
    if (this.steps > maxFormulaSteps) {
      return fail(
        `Formula takes more than ${maxFormulaSteps} steps to calculate`
      );
    }
    switch (node.type) {
      case "number":
        return numberValue(node.value);
      case "string":
        return textValue(node.value);
      case "boolean":
        return bool(node.value);
      case "prop":
        return fromInput(this.context.getValue(node.key));
      case "variable": {
        const scope = this.scopes[this.scopes.length - 1];
        if (!scope) {
          return fail(
            `${node.name} can only be used inside list functions such as map()`
          );
        }
        return node.name === "index" ? numberValue(scope.index) : scope.current;
      }
      case "unary": {
        const operand = toScalar(this.evaluate(node.operand, depth + 1));
        if (node.operator === "not") {
          return bool(!toCondition(operand, "not"));
        }
        if (operand.kind === "empty") {
          return operand;
        }
        return operand.kind === "number"
          ? numberValue(-operand.value)
          : fail("Operator - expects a number");
      }
      case "binary":
        return this.binary(node, depth);
      case "call":
        return this.call(node, depth);
    }
  }

  private binary(
    node: Extract<FormulaNode, { type: "binary" }>,
    depth: number
  ): FormulaValue {
    const { operator } = node;
    if (operator === "and" || operator === "or") {
      const left = toCondition(this.evaluate(node.left, depth + 1), operator);
      if (operator === "and" ? !left : left) {
        return bool(left);
      }
      return bool(toCondition(this.evaluate(node.right, depth + 1), operator));
    }

    const a = toScalar(this.evaluate(node.left, depth + 1));
    const b = toScalar(this.evaluate(node.right, depth + 1));
    switch (operator) {
      case "+":
        if (a.kind === "text" || b.kind === "text") {
          return textValue(valueToText(a) + valueToText(b));
        }
        return a.kind === "number" && b.kind === "number"
          ? numberValue(a.value + b.value)
          : arithmetic(operator, a, b);
      case "==":
        return bool(equals(a, b, operator));
      case "!=":
        return bool(!equals(a, b, operator));
      case "<":
      case "<=":
      case ">":
      case ">=": {
        if (a.kind === "empty" || b.kind === "empty") {
          return bool(false);
        }
        const result = order(a, b, operator);
        return bool(
          operator === "<"
            ? result < 0
            : operator === "<="
              ? result <= 0
              : operator === ">"
                ? result > 0
                : result >= 0
        );
      }
      default:
        return arithmetic(operator, a, b);
    }
  }

  private call(
    node: Extract<FormulaNode, { type: "call" }>,
    depth: number
  ): FormulaValue {
    if (node.name.toLowerCase() === "prop" && node.args.length === 2) {
      return this.relatedProp(node.args[0], node.args[1], depth);
    }
    const definition = findFormulaFunction(node.name);
    if (!definition) {
      return fail(`Unknown function ${node.name}()`);
    }
    const count = node.args.length;
    if (
      count < definition.min ||
      (definition.max !== undefined && count > definition.max) ||
      (definition.odd && count % 2 === 0)
    ) {
      return fail(`${node.name}() was given the wrong number of arguments`);
    }
    const env = {
      now: this.context.now,
      timeZone: this.context.timeZone,
    };
    if (definition.runLazy) {
      return definition.runLazy(
        node.args.map(
          (arg) => (scope?: FormulaScope) =>
            scope
              ? this.inScope(scope, () => this.evaluate(arg, depth + 1))
              : this.evaluate(arg, depth + 1)
        ),
        env
      );
    }
    // Functions that do not take lists read them as text.
    const args = node.args.map((arg) => {
      const value = this.evaluate(arg, depth + 1);
      return definition.lists ? value : toScalar(value);
    });
    return definition.run(args, env);
  }

  /** Calculates an expression with current and index set to an item. */
  private inScope(scope: FormulaScope, calculate: () => FormulaValue) {
    this.scopes.push(scope);
    try {
      return calculate();
    } finally {
      this.scopes.pop();
    }
  }

  /** Reads a property of a related row, as in current.prop("id"). */
  private relatedProp(
    receiver: FormulaNode,
    key: FormulaNode,
    depth: number
  ): FormulaValue {
    const row = this.evaluate(receiver, depth + 1);
    if (key.type !== "string") {
      return fail("prop() expects the id of a property as a string");
    }
    if (row.kind === "empty") {
      return emptyValue;
    }
    if (row.kind !== "row") {
      return fail("prop() can only read the properties of related rows");
    }
    return fromInput(
      this.context.getRelatedValue?.(row.id, key.value) ?? { kind: "empty" }
    );
  }
}

/**
 * Calculates a formula for one row. Never throws, a failed calculation gives
 * an error result.
 *
 * @param ast the formula as read by parseFormula.
 * @param context how to read the values of the row and what time it is.
 * @returns the result, or null when the formula gives no value.
 */
export function evaluateFormula(
  ast: FormulaNode,
  context: FormulaContext
): DatabaseFormulaValue | null {
  try {
    const value = toScalar(new Evaluator(context).evaluate(ast));
    switch (value.kind) {
      case "number":
      case "text":
      case "boolean":
        return value;
      case "date":
        return { kind: "date", value: toDateValue(value) };
      default:
        return null;
    }
  } catch (error) {
    return {
      kind: "error",
      message:
        error instanceof FormulaRuntimeError
          ? error.message
          : "Formula could not be calculated",
    };
  }
}
