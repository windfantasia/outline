import { DatabaseValidation } from "../DatabasePropertyHelper";
import { tokenize, type FormulaToken } from "./tokenizer";
import type { FormulaBinaryOperator, FormulaError, FormulaNode } from "./types";

/** Thrown inside the parser and turned into a result by parseFormula. */
class ParseError extends Error {
  constructor(
    message: string,
    readonly position: number
  ) {
    super(message);
  }
}

/** A recursive descent parser over the tokens of one formula. */
class Parser {
  private index = 0;
  private depth = 0;

  constructor(private readonly tokens: FormulaToken[]) {}

  parse(): FormulaNode {
    const node = this.parseOr();
    const token = this.peek();
    if (token.type !== "eof") {
      throw new ParseError(
        token.type === "paren" && token.value === ")"
          ? "Unexpected closing parenthesis"
          : "Unexpected token",
        token.start
      );
    }
    return node;
  }

  private peek(offset = 0): FormulaToken {
    return this.tokens[Math.min(this.index + offset, this.tokens.length - 1)];
  }

  private next(): FormulaToken {
    const token = this.peek();
    this.index++;
    return token;
  }

  private enter(position: number) {
    this.depth++;
    if (this.depth > DatabaseValidation.maxFormulaDepth) {
      throw new ParseError(
        `Formula is nested more than ${DatabaseValidation.maxFormulaDepth} levels deep`,
        position
      );
    }
  }

  private leave() {
    this.depth--;
  }

  /** Whether the next token is the operator or keyword, as a binary one. */
  private matchOperator(symbols: string[], keyword?: string): string | null {
    const token = this.peek();
    if (token.type === "operator" && symbols.includes(token.value)) {
      this.next();
      return token.value;
    }
    if (
      keyword &&
      token.type === "ident" &&
      token.value.toLowerCase() === keyword
    ) {
      this.next();
      return keyword;
    }
    return null;
  }

  private binary(
    operator: FormulaBinaryOperator,
    left: FormulaNode,
    right: FormulaNode,
    position: number
  ): FormulaNode {
    return { type: "binary", operator, left, right, position };
  }

  private parseOr(): FormulaNode {
    this.enter(this.peek().start);
    let left = this.parseAnd();
    for (;;) {
      const position = this.peek().start;
      if (!this.matchOperator(["||"], "or")) {
        break;
      }
      left = this.binary("or", left, this.parseAnd(), position);
    }
    this.leave();
    return left;
  }

  private parseAnd(): FormulaNode {
    let left = this.parseEquality();
    for (;;) {
      const position = this.peek().start;
      if (!this.matchOperator(["&&"], "and")) {
        break;
      }
      left = this.binary("and", left, this.parseEquality(), position);
    }
    return left;
  }

  private parseEquality(): FormulaNode {
    let left = this.parseComparison();
    for (;;) {
      const position = this.peek().start;
      const operator = this.matchOperator(["==", "!="]);
      if (!operator) {
        break;
      }
      left = this.binary(
        operator as FormulaBinaryOperator,
        left,
        this.parseComparison(),
        position
      );
    }
    return left;
  }

  private parseComparison(): FormulaNode {
    let left = this.parseAdditive();
    for (;;) {
      const position = this.peek().start;
      const operator = this.matchOperator(["<", "<=", ">", ">="]);
      if (!operator) {
        break;
      }
      left = this.binary(
        operator as FormulaBinaryOperator,
        left,
        this.parseAdditive(),
        position
      );
    }
    return left;
  }

  private parseAdditive(): FormulaNode {
    let left = this.parseMultiplicative();
    for (;;) {
      const position = this.peek().start;
      const operator = this.matchOperator(["+", "-"]);
      if (!operator) {
        break;
      }
      left = this.binary(
        operator as FormulaBinaryOperator,
        left,
        this.parseMultiplicative(),
        position
      );
    }
    return left;
  }

  private parseMultiplicative(): FormulaNode {
    let left = this.parsePower();
    for (;;) {
      const position = this.peek().start;
      const operator = this.matchOperator(["*", "/", "%"]);
      if (!operator) {
        break;
      }
      left = this.binary(
        operator as FormulaBinaryOperator,
        left,
        this.parsePower(),
        position
      );
    }
    return left;
  }

  /** The power operator, which groups from the right. */
  private parsePower(): FormulaNode {
    const left = this.parseUnary();
    const position = this.peek().start;
    if (this.matchOperator(["^"])) {
      this.enter(position);
      const right = this.parsePower();
      this.leave();
      return this.binary("^", left, right, position);
    }
    return left;
  }

  private parseUnary(): FormulaNode {
    const token = this.peek();
    const isNotKeyword =
      token.type === "ident" &&
      token.value.toLowerCase() === "not" &&
      !(this.peek(1).type === "paren" && this.peek(1).value === "(");
    if (
      (token.type === "operator" &&
        (token.value === "-" || token.value === "!")) ||
      isNotKeyword
    ) {
      this.next();
      this.enter(token.start);
      const operand = this.parseUnary();
      this.leave();
      return {
        type: "unary",
        operator: token.value === "-" ? "-" : "not",
        operand,
        position: token.start,
      };
    }
    return this.parseMethods(this.parsePrimary());
  }

  /**
   * Reads the method calls that follow a value, as in x.map(current * 2),
   * each a call of the function with the value as first argument.
   */
  private parseMethods(receiver: FormulaNode): FormulaNode {
    let node = receiver;
    let levels = 0;
    while (this.peek().type === "dot") {
      const dot = this.next();
      const name = this.next();
      if (name.type !== "ident") {
        throw new ParseError(
          "Expected the name of a function after .",
          name.start
        );
      }
      const open = this.next();
      if (open.type !== "paren" || open.value !== "(") {
        throw new ParseError(`Expected ( after ${name.value}`, open.start);
      }
      this.enter(dot.start);
      levels++;
      const args = this.parseArguments();
      if (
        name.value.toLowerCase() === "prop" &&
        (args.length !== 1 || args[0].type !== "string")
      ) {
        throw new ParseError(
          'prop() takes the id of a property as a string, such as current.prop("id")',
          name.start
        );
      }
      node = {
        type: "call",
        name: name.value,
        args: [node, ...args],
        position: name.start,
      };
    }
    for (; levels > 0; levels--) {
      this.leave();
    }
    return node;
  }

  private parsePrimary(): FormulaNode {
    const token = this.next();
    switch (token.type) {
      case "number":
        return { type: "number", value: token.value, position: token.start };
      case "string":
        return { type: "string", value: token.value, position: token.start };
      case "paren": {
        if (token.value === ")") {
          throw new ParseError("Unexpected closing parenthesis", token.start);
        }
        const inner = this.parseOr();
        this.expectClose();
        return inner;
      }
      case "ident": {
        const nextToken = this.peek();
        if (nextToken.type === "paren" && nextToken.value === "(") {
          this.next();
          return this.parseCall(token);
        }
        const lower = token.value.toLowerCase();
        if (lower === "current" || lower === "index") {
          return { type: "variable", name: lower, position: token.start };
        }
        if (lower === "true" || lower === "false") {
          return {
            type: "boolean",
            value: lower === "true",
            position: token.start,
          };
        }
        throw new ParseError(
          `Unexpected "${token.value}", properties are read with prop("name")`,
          token.start
        );
      }
      case "eof":
        throw new ParseError("Unexpected end of formula", token.start);
      default:
        throw new ParseError("Unexpected token", token.start);
    }
  }

  private expectClose() {
    const token = this.next();
    if (token.type !== "paren" || token.value !== ")") {
      throw new ParseError(
        token.type === "eof" ? "Missing closing parenthesis" : "Expected )",
        token.start
      );
    }
  }

  /** Reads the arguments of a call, after the opening parenthesis. */
  private parseArguments(): FormulaNode[] {
    const args: FormulaNode[] = [];
    const first = this.peek();
    if (first.type === "paren" && first.value === ")") {
      this.next();
      return args;
    }
    for (;;) {
      args.push(this.parseOr());
      const token = this.next();
      if (token.type === "comma") {
        continue;
      }
      if (token.type === "paren" && token.value === ")") {
        return args;
      }
      throw new ParseError(
        token.type === "eof"
          ? "Missing closing parenthesis"
          : "Expected , or )",
        token.start
      );
    }
  }

  private parseCall(name: FormulaToken & { type: "ident" }): FormulaNode {
    const args = this.parseArguments();

    if (name.value.toLowerCase() === "prop") {
      const [arg] = args;
      if (args.length !== 1 || arg.type !== "string") {
        throw new ParseError(
          'prop() takes the name of a property as a string, such as prop("Name")',
          name.start
        );
      }
      return { type: "prop", key: arg.value, position: name.start };
    }

    return { type: "call", name: name.value, args, position: name.start };
  }
}

/**
 * Reads a formula into a tree.
 *
 * @param source the formula as written.
 * @returns the tree, or the first error found and where.
 */
export function parseFormula(
  source: string
): { ast: FormulaNode } | { error: FormulaError } {
  if (source.length > DatabaseValidation.maxFormulaLength) {
    return {
      error: {
        message: `Formula must be ${DatabaseValidation.maxFormulaLength} characters or less`,
        position: DatabaseValidation.maxFormulaLength,
      },
    };
  }
  const result = tokenize(source);
  if ("error" in result) {
    return result;
  }
  try {
    return { ast: new Parser(result.tokens).parse() };
  } catch (error) {
    if (error instanceof ParseError) {
      return { error: { message: error.message, position: error.position } };
    }
    return { error: { message: "Formula could not be read", position: 0 } };
  }
}
