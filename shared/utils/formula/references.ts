import { DatabaseCalculation, DatabasePropertyType } from "../../types";
import { parseFormula } from "./parser";
import { quoteFormulaString, tokenize } from "./tokenizer";
import { findFormulaFunction } from "./functions";
import type {
  FormulaError,
  FormulaNode,
  FormulaProperty,
  FormulaResultType,
} from "./types";

/** The key that stands for the title of the row. */
const titleKey = "title";

/**
 * Lists the properties a formula reads.
 *
 * @param ast the formula as read by parseFormula.
 * @returns the names or ids written in prop(), without duplicates, in the
 * order they first appear.
 */
export function formulaReferences(ast: FormulaNode): string[] {
  const keys = new Set<string>();
  const visit = (node: FormulaNode) => {
    switch (node.type) {
      case "prop":
        keys.add(node.key);
        break;
      case "unary":
        visit(node.operand);
        break;
      case "binary":
        visit(node.left);
        visit(node.right);
        break;
      case "call":
        node.args.forEach(visit);
        break;
      default:
        break;
    }
  };
  visit(ast);
  return [...keys];
}

/**
 * Tells whether a formula reads properties of related rows, with a method
 * such as current.prop("id").
 *
 * @param ast the formula as read by parseFormula.
 * @returns true when the formula reads a property of a related row.
 */
export function formulaReadsRelatedRows(ast: FormulaNode): boolean {
  switch (ast.type) {
    case "unary":
      return formulaReadsRelatedRows(ast.operand);
    case "binary":
      return (
        formulaReadsRelatedRows(ast.left) || formulaReadsRelatedRows(ast.right)
      );
    case "call":
      return (
        (ast.name.toLowerCase() === "prop" && ast.args.length === 2) ||
        ast.args.some(formulaReadsRelatedRows)
      );
    default:
      return false;
  }
}

/**
 * Finds the property a key written in prop() stands for. The id is tried
 * first, then the name without regard to case. "title" is the title of the
 * row and never a property by name.
 *
 * @param key the name or id.
 * @param properties the properties of the collection.
 * @returns the property, undefined if there is none or the key is "title".
 */
export function findFormulaProperty<T extends FormulaProperty>(
  key: string,
  properties: T[]
): T | undefined {
  const byId = properties.find((property) => property.id === key);
  if (byId) {
    return byId;
  }
  const lower = key.trim().toLowerCase();
  if (lower === titleKey) {
    return undefined;
  }
  return properties.find(
    (property) => property.name.trim().toLowerCase() === lower
  );
}

function convertReferences(
  source: string,
  convert: (key: string) => string | undefined
): { formula: string } | { error: FormulaError } {
  const result = tokenize(source);
  if ("error" in result) {
    return result;
  }
  const { tokens } = result;
  const edits: { start: number; end: number; text: string }[] = [];
  for (let i = 0; i + 2 < tokens.length; i++) {
    const [name, open, arg] = [tokens[i], tokens[i + 1], tokens[i + 2]];
    // A method such as current.prop("id") reads a related row by id, and is
    // left as it is.
    const isMethod = i > 0 && tokens[i - 1].type === "dot";
    if (
      !isMethod &&
      name.type === "ident" &&
      name.value.toLowerCase() === "prop" &&
      open.type === "paren" &&
      open.value === "(" &&
      arg.type === "string"
    ) {
      const converted = convert(arg.value);
      if (converted === undefined) {
        return {
          error: {
            message: `Unknown property "${arg.value}"`,
            position: arg.start,
          },
        };
      }
      edits.push({
        start: arg.start,
        end: arg.end,
        text: quoteFormulaString(converted),
      });
    }
  }

  let formula = source;
  for (const edit of edits.reverse()) {
    formula =
      formula.slice(0, edit.start) + edit.text + formula.slice(edit.end);
  }
  return { formula };
}

/**
 * Rewrites the properties a formula reads from names to ids, the way a
 * formula is stored. Text inside string literals is left as it is.
 *
 * @param source the formula as written, with names or ids.
 * @param properties the properties of the collection.
 * @returns the formula with ids, or the first property that was not found.
 */
export function toStoredFormula(
  source: string,
  properties: FormulaProperty[]
): { formula: string } | { error: FormulaError } {
  return convertReferences(source, (key) => {
    const property = findFormulaProperty(key, properties);
    if (property) {
      return property.id;
    }
    return key.trim().toLowerCase() === titleKey ? titleKey : undefined;
  });
}

/**
 * Rewrites the properties a stored formula reads from ids to names, the way
 * the editor shows it. A property whose name is "title" is kept as an id, as
 * prop("title") reads the title of the row.
 *
 * @param source the formula as stored.
 * @param properties the properties of the collection.
 * @returns the formula with names, or the first property that was not found.
 */
export function toDisplayFormula(
  source: string,
  properties: FormulaProperty[]
): { formula: string } | { error: FormulaError } {
  return convertReferences(source, (key) => {
    const property = findFormulaProperty(key, properties);
    if (property) {
      return property.name.trim().toLowerCase() === titleKey
        ? property.id
        : property.name;
    }
    return key.trim().toLowerCase() === titleKey ? titleKey : undefined;
  });
}

const textTypes = new Set<DatabasePropertyType>([
  DatabasePropertyType.Text,
  DatabasePropertyType.Url,
  DatabasePropertyType.Email,
  DatabasePropertyType.Phone,
  DatabasePropertyType.Select,
  DatabasePropertyType.Status,
  DatabasePropertyType.MultiSelect,
  DatabasePropertyType.Person,
  DatabasePropertyType.Relation,
  DatabasePropertyType.File,
  DatabasePropertyType.CreatedBy,
  DatabasePropertyType.UpdatedBy,
]);

function propertyResultType(
  property: FormulaProperty,
  properties: FormulaProperty[],
  seen: Set<string>
): FormulaResultType {
  const { type } = property;
  if (
    type === DatabasePropertyType.Number ||
    type === DatabasePropertyType.UniqueId
  ) {
    return "number";
  }
  if (textTypes.has(type)) {
    return "text";
  }
  if (type === DatabasePropertyType.Checkbox) {
    return "boolean";
  }
  if (
    type === DatabasePropertyType.Date ||
    type === DatabasePropertyType.CreatedTime ||
    type === DatabasePropertyType.UpdatedTime
  ) {
    return "date";
  }
  if (type === DatabasePropertyType.Rollup) {
    const calculation = property.options?.rollupCalculation;
    return !calculation ||
      calculation === "show_original" ||
      calculation === DatabaseCalculation.Min ||
      calculation === DatabaseCalculation.Max ||
      calculation === DatabaseCalculation.Range
      ? "unknown"
      : "number";
  }
  if (type === DatabasePropertyType.Formula) {
    const source = property.options?.formula;
    if (!source || seen.has(property.id)) {
      return "unknown";
    }
    const parsed = parseFormula(source);
    return "ast" in parsed
      ? inferType(parsed.ast, properties, new Set([...seen, property.id]))
      : "unknown";
  }
  return "unknown";
}

function inferType(
  node: FormulaNode,
  properties: FormulaProperty[],
  seen: Set<string>
): FormulaResultType {
  switch (node.type) {
    case "number":
      return "number";
    case "string":
      return "text";
    case "boolean":
      return "boolean";
    case "variable":
      return node.name === "index" ? "number" : "unknown";
    case "prop": {
      const property = findFormulaProperty(node.key, properties);
      if (!property) {
        return node.key.trim().toLowerCase() === titleKey ? "text" : "unknown";
      }
      return propertyResultType(property, properties, seen);
    }
    case "unary":
      return node.operator === "-" ? "number" : "boolean";
    case "binary": {
      switch (node.operator) {
        case "+": {
          const left = inferType(node.left, properties, seen);
          const right = inferType(node.right, properties, seen);
          if (left === "text" || right === "text") {
            return "text";
          }
          return left === "number" && right === "number" ? "number" : "unknown";
        }
        case "-":
        case "*":
        case "/":
        case "%":
        case "^":
          return "number";
        default:
          return "boolean";
      }
    }
    case "call": {
      const definition = findFormulaFunction(node.name);
      if (!definition) {
        return "unknown";
      }
      if (definition.returns !== "same") {
        return definition.returns;
      }
      // if() and ifs() give the type of their branches when all agree.
      const branches =
        node.name.toLowerCase() === "if"
          ? node.args.slice(1)
          : node.args.filter(
              (_, i) => i % 2 === 1 || i === node.args.length - 1
            );
      const types = new Set(
        branches.map((branch) => inferType(branch, properties, seen))
      );
      return types.size === 1 ? [...types][0] : "unknown";
    }
  }
}

/**
 * Tells the type of the result of a formula without calculating it, as far
 * as it can be known. A formula that can give values of different types, such
 * as an if() with branches of different types, is unknown.
 *
 * @param ast the formula as read by parseFormula.
 * @param properties the properties of the collection.
 * @returns the type of the result.
 */
export function formulaResultType(
  ast: FormulaNode,
  properties: FormulaProperty[]
): FormulaResultType {
  return inferType(ast, properties, new Set());
}

/** The order formulas are calculated in. */
export type FormulaOrder = {
  /**
   * The ids of the formula properties that are not part of a cycle, each
   * after the formulas it reads.
   */
  order: string[];
  /** The ids of the formula properties that read themselves, through others. */
  cyclic: string[];
  /**
   * For each formula in order, how many levels of formulas it reads, which is
   * 0 for a formula that reads no formula.
   */
  depth: Record<string, number>;
};

/**
 * Sorts the formula properties so that each comes after the formulas it
 * reads, and finds those that read themselves. Formulas that cannot be read
 * count as reading nothing.
 *
 * @param properties the properties of the collection.
 * @returns the order to calculate them in, the cyclic ones and the depth of
 * each formula's references.
 */
export function orderFormulas(properties: FormulaProperty[]): FormulaOrder {
  const formulas = properties.filter(
    (property) => property.type === DatabasePropertyType.Formula
  );
  const dependencies = new Map<string, string[]>();
  for (const property of formulas) {
    const parsed = property.options?.formula
      ? parseFormula(property.options.formula)
      : undefined;
    const ids = new Set<string>();
    if (parsed && "ast" in parsed) {
      for (const key of formulaReferences(parsed.ast)) {
        const target = findFormulaProperty(key, formulas);
        if (target) {
          ids.add(target.id);
        }
      }
    }
    dependencies.set(property.id, [...ids]);
  }

  // Tarjan's algorithm, which finds the groups of formulas that read each
  // other and lists a group after the groups it reads.
  const indexOf = new Map<string, number>();
  const lowLink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const groups: string[][] = [];
  let counter = 0;
  const connect = (id: string) => {
    indexOf.set(id, counter);
    lowLink.set(id, counter);
    counter++;
    stack.push(id);
    onStack.add(id);
    for (const next of dependencies.get(id) ?? []) {
      if (!indexOf.has(next)) {
        connect(next);
        lowLink.set(id, Math.min(lowLink.get(id)!, lowLink.get(next)!));
      } else if (onStack.has(next)) {
        lowLink.set(id, Math.min(lowLink.get(id)!, indexOf.get(next)!));
      }
    }
    if (lowLink.get(id) === indexOf.get(id)) {
      const group: string[] = [];
      let member: string | undefined;
      do {
        member = stack.pop()!;
        onStack.delete(member);
        group.push(member);
      } while (member !== id);
      groups.push(group);
    }
  };
  for (const property of formulas) {
    if (!indexOf.has(property.id)) {
      connect(property.id);
    }
  }

  const order: string[] = [];
  const cyclic: string[] = [];
  const depth: Record<string, number> = {};
  const cyclicIds = new Set<string>();
  for (const group of groups) {
    const [only] = group;
    if (group.length > 1 || dependencies.get(only)?.includes(only)) {
      group.forEach((id) => cyclicIds.add(id));
    }
  }
  for (const property of formulas) {
    if (cyclicIds.has(property.id)) {
      cyclic.push(property.id);
    }
  }
  for (const group of groups) {
    const [id] = group;
    if (cyclicIds.has(id)) {
      continue;
    }
    order.push(id);
    depth[id] = (dependencies.get(id) ?? []).reduce(
      (max, dependency) => Math.max(max, (depth[dependency] ?? 0) + 1),
      0
    );
  }
  return { order, cyclic, depth };
}
