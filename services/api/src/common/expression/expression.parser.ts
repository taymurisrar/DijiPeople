import { parseFixed } from './fixed-point';
import {
  EXPRESSION_LIMITS,
  FUNCTION_NAMES,
  type ArithmeticOp,
  type ComparisonOp,
  type ExprNode,
  type ExpressionProblem,
  type FunctionName,
  type ParseResult,
} from './expression.types';

/*
 * The grammar, in full:
 *   expr    := compare
 *   compare := sum (('<'|'<='|'>'|'>='|'=='|'!=') sum)?
 *   sum     := product (('+'|'-') product)*
 *   product := unary (('*'|'/') unary)*
 *   unary   := '-' unary | primary
 *   primary := NUMBER | NAME | NAME '(' [expr (',' expr)*] ')' | '(' expr ')'
 * ASCII only: a homoglyph, a zero-width character or a right-to-left override is refused, not
 * guessed at. Names are dotted metric keys; a function name is only valid before '('.
 */
type Token = {
  kind: 'num' | 'name' | 'op' | 'lparen' | 'rparen' | 'comma' | 'end';
  text: string;
  pos: number;
};

class ParseFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly position: number,
  ) {
    super(message);
  }
}

const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
const isDigit = (c: string) => c >= '0' && c <= '9';
const isNameStart = (c: string) =>
  (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_';
const isNameChar = (c: string) => isNameStart(c) || isDigit(c);

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    const code = source.charCodeAt(i);
    if (code > 126 || (code < 32 && c !== '\n' && c !== '\t' && c !== '\r')) {
      throw new ParseFailure(
        'EXPRESSION_CHARACTER',
        'Use plain letters, digits and operators only.',
        i,
      );
    }
    if (c === ' ' || c === '\n' || c === '\t' || c === '\r') {
      i += 1;
    } else if (isDigit(c)) {
      let j = i;
      while (j < source.length && isDigit(source[j])) j += 1;
      if (source[j] === '.') {
        j += 1;
        if (!isDigit(source[j] ?? '')) {
          throw new ParseFailure(
            'EXPRESSION_NUMBER',
            'A number needs digits after the decimal point.',
            i,
          );
        }
        while (j < source.length && isDigit(source[j])) j += 1;
      }
      tokens.push({ kind: 'num', text: source.slice(i, j), pos: i });
      i = j;
    } else if (isNameStart(c)) {
      let j = i;
      while (j < source.length) {
        if (isNameChar(source[j])) j += 1;
        else if (source[j] === '.' && isNameStart(source[j + 1] ?? '')) j += 1;
        else break;
      }
      tokens.push({ kind: 'name', text: source.slice(i, j), pos: i });
      i = j;
    } else if (c === '(') {
      tokens.push({ kind: 'lparen', text: c, pos: i });
      i += 1;
    } else if (c === ')') {
      tokens.push({ kind: 'rparen', text: c, pos: i });
      i += 1;
    } else if (c === ',') {
      tokens.push({ kind: 'comma', text: c, pos: i });
      i += 1;
    } else if ('+-*/'.includes(c)) {
      tokens.push({ kind: 'op', text: c, pos: i });
      i += 1;
    } else if (c === '<' || c === '>' || c === '=' || c === '!') {
      const two = source.slice(i, i + 2);
      if (two === '<=' || two === '>=' || two === '==' || two === '!=') {
        tokens.push({ kind: 'op', text: two, pos: i });
        i += 2;
      } else if (c === '<' || c === '>') {
        tokens.push({ kind: 'op', text: c, pos: i });
        i += 1;
      } else {
        throw new ParseFailure(
          'EXPRESSION_OPERATOR',
          `"${c}" is not an operator here. Use == or !=.`,
          i,
        );
      }
    } else {
      throw new ParseFailure(
        'EXPRESSION_CHARACTER',
        `"${c}" is not allowed in a formula.`,
        i,
      );
    }
  }
  tokens.push({ kind: 'end', text: '', pos: source.length });
  return tokens;
}

const ARITY: Record<FunctionName, [number, number]> = {
  min: [1, EXPRESSION_LIMITS.maxArguments],
  max: [1, EXPRESSION_LIMITS.maxArguments],
  sum: [1, EXPRESSION_LIMITS.maxArguments],
  avg: [1, EXPRESSION_LIMITS.maxArguments],
  ratio: [2, 2],
  coalesce: [2, EXPRESSION_LIMITS.maxArguments],
  if: [3, 3],
};

const isFunction = (name: string): name is FunctionName =>
  (FUNCTION_NAMES as readonly string[]).includes(name);

class Parser {
  private index = 0;
  nodes = 0;
  constructor(private readonly tokens: Token[]) {}

  private peek() {
    return this.tokens[this.index];
  }
  private take() {
    return this.tokens[this.index++];
  }

  private made<T extends Omit<ExprNode, 'pos' | 'depth'>>(
    node: T,
    pos: number,
    children: ExprNode[],
  ): ExprNode {
    this.nodes += 1;
    if (this.nodes > EXPRESSION_LIMITS.maxNodes) {
      throw new ParseFailure(
        'EXPRESSION_TOO_LARGE',
        `A formula may have at most ${EXPRESSION_LIMITS.maxNodes} parts.`,
        pos,
      );
    }
    const depth = 1 + children.reduce((m, c) => Math.max(m, c.depth), 0);
    if (depth > EXPRESSION_LIMITS.maxDepth) {
      throw new ParseFailure(
        'EXPRESSION_TOO_DEEP',
        `A formula may nest at most ${EXPRESSION_LIMITS.maxDepth} levels.`,
        pos,
      );
    }
    return { ...node, pos, depth } as unknown as ExprNode;
  }

  /** Guards the recursion itself, so hostile nesting cannot exhaust the stack before the tree check. */
  private nest = 0;
  private enter(pos: number) {
    this.nest += 1;
    if (this.nest > EXPRESSION_LIMITS.maxNesting) {
      throw new ParseFailure(
        'EXPRESSION_TOO_DEEP',
        `A formula may nest at most ${EXPRESSION_LIMITS.maxNesting} levels.`,
        pos,
      );
    }
  }

  parseAll(): ExprNode {
    const node = this.compare();
    const t = this.peek();
    if (t.kind !== 'end') {
      throw new ParseFailure(
        'EXPRESSION_SYNTAX',
        `Unexpected "${t.text}".`,
        t.pos,
      );
    }
    return node;
  }

  private compare(): ExprNode {
    this.enter(this.peek().pos);
    const left = this.sum();
    const t = this.peek();
    let node = left;
    if (
      t.kind === 'op' &&
      ['<', '<=', '>', '>=', '==', '!='].includes(t.text)
    ) {
      this.take();
      const right = this.sum();
      node = this.made(
        { t: 'cmp', op: t.text as ComparisonOp, a: left, b: right },
        t.pos,
        [left, right],
      );
      const next = this.peek();
      if (
        next.kind === 'op' &&
        ['<', '<=', '>', '>=', '==', '!='].includes(next.text)
      ) {
        throw new ParseFailure(
          'EXPRESSION_SYNTAX',
          'Compare two values at a time; use if() to combine comparisons.',
          next.pos,
        );
      }
    }
    this.nest -= 1;
    return node;
  }

  private sum(): ExprNode {
    let left = this.product();
    for (;;) {
      const t = this.peek();
      if (t.kind === 'op' && (t.text === '+' || t.text === '-')) {
        this.take();
        const right = this.product();
        left = this.made(
          { t: 'bin', op: t.text as ArithmeticOp, a: left, b: right },
          t.pos,
          [left, right],
        );
      } else return left;
    }
  }

  private product(): ExprNode {
    let left = this.unary();
    for (;;) {
      const t = this.peek();
      if (t.kind === 'op' && (t.text === '*' || t.text === '/')) {
        this.take();
        const right = this.unary();
        left = this.made(
          { t: 'bin', op: t.text as ArithmeticOp, a: left, b: right },
          t.pos,
          [left, right],
        );
      } else return left;
    }
  }

  private unary(): ExprNode {
    const t = this.peek();
    if (t.kind === 'op' && t.text === '-') {
      this.take();
      this.enter(t.pos);
      const a = this.unary();
      this.nest -= 1;
      return this.made({ t: 'neg', a }, t.pos, [a]);
    }
    return this.primary();
  }

  private primary(): ExprNode {
    const t = this.take();
    if (t.kind === 'num') {
      if (parseFixed(t.text) === null) {
        throw new ParseFailure(
          'EXPRESSION_NUMBER',
          'Numbers may have up to 18 whole digits and 9 decimals.',
          t.pos,
        );
      }
      return this.made({ t: 'num', v: t.text }, t.pos, []);
    }
    if (t.kind === 'lparen') {
      const inner = this.compare();
      const close = this.take();
      if (close.kind !== 'rparen') {
        throw new ParseFailure('EXPRESSION_SYNTAX', 'Missing ")".', close.pos);
      }
      return inner;
    }
    if (t.kind === 'name') {
      const segments = t.text.split('.');
      if (segments.some((s) => FORBIDDEN_SEGMENTS.has(s))) {
        throw new ParseFailure(
          'EXPRESSION_NAME',
          `"${t.text}" is not a metric.`,
          t.pos,
        );
      }
      if (this.peek().kind === 'lparen') {
        if (!isFunction(t.text)) {
          throw new ParseFailure(
            'EXPRESSION_FUNCTION',
            `"${t.text}" is not a function. Use ${FUNCTION_NAMES.join(', ')}.`,
            t.pos,
          );
        }
        this.take();
        const args: ExprNode[] = [];
        if (this.peek().kind !== 'rparen') {
          for (;;) {
            args.push(this.compare());
            if (this.peek().kind === 'comma') {
              this.take();
              if (args.length >= EXPRESSION_LIMITS.maxArguments) {
                throw new ParseFailure(
                  'EXPRESSION_ARGUMENTS',
                  `A call takes at most ${EXPRESSION_LIMITS.maxArguments} values.`,
                  t.pos,
                );
              }
            } else break;
          }
        }
        const close = this.take();
        if (close.kind !== 'rparen') {
          throw new ParseFailure(
            'EXPRESSION_SYNTAX',
            'Missing ")".',
            close.pos,
          );
        }
        const [min, max] = ARITY[t.text];
        if (args.length < min || args.length > max) {
          throw new ParseFailure(
            'EXPRESSION_ARGUMENTS',
            min === max
              ? `${t.text}() takes exactly ${min} values.`
              : `${t.text}() takes ${min} to ${max} values.`,
            t.pos,
          );
        }
        return this.made({ t: 'call', fn: t.text, args }, t.pos, args);
      }
      if (isFunction(t.text)) {
        throw new ParseFailure(
          'EXPRESSION_FUNCTION',
          `${t.text} is a function; call it as ${t.text}(...).`,
          t.pos,
        );
      }
      return this.made({ t: 'ref', key: t.text }, t.pos, []);
    }
    throw new ParseFailure(
      'EXPRESSION_SYNTAX',
      t.kind === 'end'
        ? 'The formula ends too early.'
        : `Unexpected "${t.text}".`,
      t.pos,
    );
  }
}

export function parseExpression(source: unknown): ParseResult {
  const fail = (p: ExpressionProblem): ParseResult => ({
    ok: false,
    problems: [p],
  });
  if (typeof source !== 'string') {
    return fail({
      code: 'EXPRESSION_SYNTAX',
      message: 'A formula is text.',
      position: 0,
    });
  }
  if (source.length > EXPRESSION_LIMITS.maxSourceLength) {
    return fail({
      code: 'EXPRESSION_TOO_LARGE',
      message: `A formula may be at most ${EXPRESSION_LIMITS.maxSourceLength} characters.`,
      position: 0,
    });
  }
  if (source.trim().length === 0) {
    return fail({
      code: 'EXPRESSION_SYNTAX',
      message: 'Write a formula.',
      position: 0,
    });
  }
  try {
    const parser = new Parser(tokenize(source));
    const ast = parser.parseAll();
    return { ok: true, ast, nodeCount: parser.nodes };
  } catch (error) {
    if (error instanceof ParseFailure) {
      return fail({
        code: error.code,
        message: error.message,
        position: error.position,
      });
    }
    throw error;
  }
}
