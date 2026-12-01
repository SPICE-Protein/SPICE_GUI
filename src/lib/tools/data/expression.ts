// A small arithmetic expression language for the `compute` node.
//
// Grammar (precedence low → high):
//   or         := and (("or" | "||") and)*
//   and        := not (("and" | "&&") not)*
//   not        := "not" not | comparison
//   comparison := additive ((">" | ">=" | "<" | "<=" | "==" | "!=") additive)?
//   additive   := multiplicative (("+" | "-") multiplicative)*
//   multiplicative := power (("*" | "/" | "%") power)*
//   power      := unary ("^" power)?
//   unary      := ("-" | "+") unary | primary
//   primary    := number | string | column | function "(" args ")" | "(" or ")"
//
// Columns are referenced as `[Any header]` or as a bare identifier when the
// header has no spaces; a bare identifier that matches no header resolves to
// null, so a renamed column produces blanks instead of a wrong number.
// Deliberately not Turing-complete: the Lua script node exists for anything
// this grammar cannot express.

export type ExpressionValue = number | string | boolean | null;

export type ExpressionToken =
  | { type: 'number'; value: number }
  | { type: 'string'; value: string }
  | { type: 'identifier'; value: string }
  | { type: 'operator'; value: string }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'comma' };

export interface CompiledExpression {
  /** Column names the expression reads. */
  references: string[];
  /** Empty when the expression parsed. */
  error: string;
  /** Evaluate against a row lookup; null means blank. */
  evaluate: (lookup: (column: string) => string) => number | null;
}

const FUNCTIONS = new Set([
  'abs',
  'sqrt',
  'cbrt',
  'ln',
  'log',
  'log10',
  'log2',
  'exp',
  'min',
  'max',
  'round',
  'floor',
  'ceil',
  'sign',
  'if',
  'isnull',
  'not',
  'len',
  'mod'
]);

function parseNumber(text: string): number {
  return Number(text);
}

export function tokenize(source: string): { tokens: ExpressionToken[]; error: string } {
  const tokens: ExpressionToken[] = [];
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === '(') {
      tokens.push({ type: 'lparen' });
      index += 1;
      continue;
    }
    if (char === ')') {
      tokens.push({ type: 'rparen' });
      index += 1;
      continue;
    }
    if (char === ',') {
      tokens.push({ type: 'comma' });
      index += 1;
      continue;
    }
    if (char === '[') {
      const end = source.indexOf(']', index + 1);
      if (end < 0) return { tokens, error: 'unclosed [column] reference' };
      tokens.push({ type: 'identifier', value: source.slice(index + 1, end).trim() });
      index = end + 1;
      continue;
    }
    if (char === '"' || char === "'") {
      const quote = char;
      let value = '';
      index += 1;
      let closed = false;
      while (index < source.length) {
        const next = source[index];
        if (next === '\\' && index + 1 < source.length) {
          value += source[index + 1];
          index += 2;
          continue;
        }
        if (next === quote) {
          closed = true;
          index += 1;
          break;
        }
        value += next;
        index += 1;
      }
      if (!closed) return { tokens, error: 'unclosed string' };
      tokens.push({ type: 'string', value });
      continue;
    }
    const numeric = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(source.slice(index));
    if (numeric) {
      tokens.push({ type: 'number', value: parseNumber(numeric[0]) });
      index += numeric[0].length;
      continue;
    }
    const identifier = /^[\p{L}_][\p{L}\p{N}_]*/u.exec(source.slice(index));
    if (identifier) {
      tokens.push({ type: 'identifier', value: identifier[0] });
      index += identifier[0].length;
      continue;
    }
    const two = source.slice(index, index + 2);
    if (['>=', '<=', '==', '!=', '&&', '||'].includes(two)) {
      tokens.push({ type: 'operator', value: two });
      index += 2;
      continue;
    }
    if ('+-*/%^<>'.includes(char)) {
      tokens.push({ type: 'operator', value: char });
      index += 1;
      continue;
    }
    return { tokens, error: `unexpected character "${char}"` };
  }
  return { tokens, error: '' };
}

function toNumber(value: ExpressionValue): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function toBoolean(value: ExpressionValue): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0 && !Number.isNaN(value);
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase();
    if (!text) return false;
    if (['false', 'no', 'n', '0'].includes(text)) return false;
    const parsed = Number(text);
    return Number.isFinite(parsed) ? parsed !== 0 : true;
  }
  return false;
}

class Parser {
  tokens: ExpressionToken[];
  index = 0;
  references = new Set<string>();
  error = '';

  constructor(tokens: ExpressionToken[]) {
    this.tokens = tokens;
  }

  peek(): ExpressionToken | undefined {
    return this.tokens[this.index];
  }

  next(): ExpressionToken | undefined {
    const token = this.tokens[this.index];
    this.index += 1;
    return token;
  }

  matchOperator(...values: string[]): string | null {
    const token = this.peek();
    if (!token) return null;
    const value =
      token.type === 'operator'
        ? token.value
        : token.type === 'identifier'
          ? token.value.toLowerCase()
          : '';
    if (values.includes(value)) {
      this.index += 1;
      return value;
    }
    return null;
  }

  fail(message: string): null {
    if (!this.error) this.error = message;
    return null;
  }

  parse(): Node | null {
    const node = this.parseOr();
    if (!this.error && this.index < this.tokens.length) this.fail('unexpected trailing input');
    return node;
  }

  parseOr(): Node | null {
    let left = this.parseAnd();
    let operator: string | null;
    while (left && (operator = this.matchOperator('or', '||'))) {
      const right = this.parseAnd();
      if (!right) return null;
      left = { kind: 'logical', op: operator === '||' ? 'or' : 'or', left, right };
    }
    return left;
  }

  parseAnd(): Node | null {
    let left = this.parseNot();
    let operator: string | null;
    while (left && (operator = this.matchOperator('and', '&&'))) {
      const right = this.parseNot();
      if (!right) return null;
      left = { kind: 'logical', op: operator === '&&' ? 'and' : 'and', left, right };
    }
    return left;
  }

  parseNot(): Node | null {
    if (this.matchOperator('not')) {
      const operand = this.parseNot();
      return operand ? { kind: 'unary', op: 'not', operand } : null;
    }
    return this.parseComparison();
  }

  parseComparison(): Node | null {
    const left = this.parseAdditive();
    if (!left) return null;
    const operator = this.matchOperator('>', '>=', '<', '<=', '==', '!=');
    if (!operator) return left;
    const right = this.parseAdditive();
    return right ? { kind: 'binary', op: operator, left, right } : null;
  }

  parseAdditive(): Node | null {
    let left = this.parseMultiplicative();
    let operator: string | null;
    while (left && (operator = this.matchOperator('+', '-'))) {
      const right = this.parseMultiplicative();
      if (!right) return null;
      left = { kind: 'binary', op: operator, left, right };
    }
    return left;
  }

  parseMultiplicative(): Node | null {
    let left = this.parsePower();
    let operator: string | null;
    while (left && (operator = this.matchOperator('*', '/', '%'))) {
      const right = this.parsePower();
      if (!right) return null;
      left = { kind: 'binary', op: operator, left, right };
    }
    return left;
  }

  parsePower(): Node | null {
    const left = this.parseUnary();
    if (!left) return null;
    if (this.matchOperator('^')) {
      const right = this.parsePower();
      return right ? { kind: 'binary', op: '^', left, right } : null;
    }
    return left;
  }

  parseUnary(): Node | null {
    const operator = this.matchOperator('-', '+');
    if (operator) {
      const operand = this.parseUnary();
      return operand ? { kind: 'unary', op: operator, operand } : null;
    }
    return this.parsePrimary();
  }

  parsePrimary(): Node | null {
    const token = this.next();
    if (!token) return this.fail('unexpected end of expression');
    if (token.type === 'number') return { kind: 'number', value: token.value };
    if (token.type === 'string') return { kind: 'string', value: token.value };
    if (token.type === 'lparen') {
      const inner = this.parseOr();
      if (!inner) return null;
      if (this.next()?.type !== 'rparen') return this.fail('missing )');
      return inner;
    }
    if (token.type === 'identifier') {
      const next = this.peek();
      if (next?.type === 'lparen') {
        const name = token.value.toLowerCase();
        if (!FUNCTIONS.has(name)) return this.fail(`unknown function "${token.value}"`);
        this.index += 1;
        const args: Node[] = [];
        if (this.peek()?.type !== 'rparen') {
          for (;;) {
            const argument = this.parseOr();
            if (!argument) return null;
            args.push(argument);
            if (this.peek()?.type === 'comma') {
              this.index += 1;
              continue;
            }
            break;
          }
        }
        if (this.next()?.type !== 'rparen') return this.fail(`missing ) after ${token.value}(`);
        const arity = arityOf(name);
        if (args.length < arity.min || args.length > arity.max) {
          return this.fail(`${token.value} expects ${arity.min === arity.max ? arity.min : `${arity.min}-${arity.max}`} argument(s)`);
        }
        return { kind: 'call', name, args };
      }
      const lower = token.value.toLowerCase();
      if (lower === 'true') return { kind: 'boolean', value: true };
      if (lower === 'false') return { kind: 'boolean', value: false };
      if (lower === 'null' || lower === 'blank' || lower === 'nil') return { kind: 'null' };
      this.references.add(token.value);
      return { kind: 'column', name: token.value };
    }
    return this.fail('unexpected token');
  }
}

type Node =
  | { kind: 'number'; value: number }
  | { kind: 'string'; value: string }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'null' }
  | { kind: 'column'; name: string }
  | { kind: 'binary'; op: string; left: Node; right: Node }
  | { kind: 'unary'; op: string; operand: Node }
  | { kind: 'logical'; op: 'and' | 'or'; left: Node; right: Node }
  | { kind: 'call'; name: string; args: Node[] };

function arityOf(name: string): { min: number; max: number } {
  switch (name) {
    case 'if':
      return { min: 2, max: 3 };
    case 'min':
    case 'max':
      return { min: 1, max: 64 };
    case 'mod':
      return { min: 2, max: 2 };
    case 'round':
      return { min: 1, max: 2 };
    case 'not':
    case 'isnull':
    case 'len':
    case 'abs':
    case 'sqrt':
    case 'cbrt':
    case 'ln':
    case 'log':
    case 'log10':
    case 'log2':
    case 'exp':
    case 'floor':
    case 'ceil':
    case 'sign':
      return { min: 1, max: 1 };
    default:
      return { min: 1, max: 4 };
  }
}

function evaluate(node: Node, lookup: (column: string) => string): ExpressionValue {
  switch (node.kind) {
    case 'number':
    case 'string':
    case 'boolean':
      return node.value;
    case 'null':
      return null;
    case 'column': {
      const raw = lookup(node.name);
      const text = raw.trim();
      if (!text) return null;
      const parsed = Number(text);
      return Number.isFinite(parsed) ? parsed : raw;
    }
    case 'unary': {
      if (node.op === 'not') return !toBoolean(evaluate(node.operand, lookup));
      const value = toNumber(evaluate(node.operand, lookup));
      if (value === null) return null;
      return node.op === '-' ? -value : value;
    }
    case 'logical': {
      const left = toBoolean(evaluate(node.left, lookup));
      if (node.op === 'and') return left ? toBoolean(evaluate(node.right, lookup)) : false;
      return left ? true : toBoolean(evaluate(node.right, lookup));
    }
    case 'binary': {
      const left = evaluate(node.left, lookup);
      const right = evaluate(node.right, lookup);
      if (['==', '!=', '>', '>=', '<', '<='].includes(node.op)) {
        const a = toNumber(left);
        const b = toNumber(right);
        const bothNumeric = a !== null && b !== null;
        const x = bothNumeric ? a : typeof left === 'string' ? left : left === null ? '' : String(left);
        const y = bothNumeric ? b : typeof right === 'string' ? right : right === null ? '' : String(right);
        switch (node.op) {
          case '==':
            return x === y;
          case '!=':
            return x !== y;
          case '>':
            return x > y;
          case '>=':
            return x >= y;
          case '<':
            return x < y;
          case '<=':
            return x <= y;
        }
      }
      const a = toNumber(left);
      const b = toNumber(right);
      if (a === null || b === null) return null;
      switch (node.op) {
        case '+':
          return a + b;
        case '-':
          return a - b;
        case '*':
          return a * b;
        case '/':
          return b === 0 ? null : a / b;
        case '%':
          return b === 0 ? null : a % b;
        case '^':
          return Math.pow(a, b);
        default:
          return null;
      }
    }
    case 'call': {
      const args = node.args.map((argument) => evaluate(argument, lookup));
      const numbers = args.map((argument) => toNumber(argument));
      const first = numbers[0];
      switch (node.name) {
        case 'if':
          return toBoolean(args[0]) ? args[1] : args.length > 2 ? args[2] : null;
        case 'isnull':
          return args[0] === null || args[0] === '';
        case 'not':
          return !toBoolean(args[0]);
        case 'len':
          return args[0] === null ? 0 : String(args[0]).length;
        case 'min': {
          const values = numbers.filter((value): value is number => value !== null);
          return values.length ? Math.min(...values) : null;
        }
        case 'max': {
          const values = numbers.filter((value): value is number => value !== null);
          return values.length ? Math.max(...values) : null;
        }
        case 'mod':
          return numbers[0] === null || numbers[1] === null || numbers[1] === 0
            ? null
            : numbers[0] % numbers[1];
        case 'round':
          if (first === null) return null;
          return numbers.length > 1 && numbers[1] !== null
            ? Number(first.toFixed(Math.min(15, Math.max(0, Math.trunc(numbers[1])))))
            : Math.round(first);
        default:
          break;
      }
      if (first === null) return null;
      switch (node.name) {
        case 'abs':
          return Math.abs(first);
        case 'sqrt':
          return first < 0 ? null : Math.sqrt(first);
        case 'cbrt':
          return Math.cbrt(first);
        case 'ln':
        case 'log':
          return first <= 0 ? null : Math.log(first);
        case 'log10':
          return first <= 0 ? null : Math.log10(first);
        case 'log2':
          return first <= 0 ? null : Math.log2(first);
        case 'exp':
          return Math.exp(first);
        case 'floor':
          return Math.floor(first);
        case 'ceil':
          return Math.ceil(first);
        case 'sign':
          return Math.sign(first);
        default:
          return null;
      }
    }
  }
}

/** Compile an expression once; evaluation is cheap per row. */
export function compileExpression(source: string): CompiledExpression {
  const text = source.trim();
  if (!text) {
    return { references: [], error: 'expression is empty', evaluate: () => null };
  }
  const { tokens, error } = tokenize(text);
  if (error) return { references: [], error, evaluate: () => null };
  const parser = new Parser(tokens);
  const tree = parser.parse();
  if (!tree || parser.error) {
    return { references: [...parser.references], error: parser.error || 'could not parse expression', evaluate: () => null };
  }
  return {
    references: [...parser.references],
    error: '',
    evaluate: (lookup) => {
      const value = evaluate(tree, lookup);
      const number = toNumber(value);
      return number;
    }
  };
}