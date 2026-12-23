import {
  fixedFromNumber,
  formatFixed,
  fxAdd,
  fxDiv,
  fxMul,
  fxSub,
  fxWithin,
  parseFixed,
} from './fixed-point';
import {
  EXPRESSION_LIMITS,
  type EvaluationResult,
  type ExprNode,
  type InputValue,
  type NotAvailableReason,
} from './expression.types';

/*
 * DP-MASTER WP-31.S1. The evaluator. A tree walk over the closed function library with three
 * properties the engine is built around:
 *  - Deterministic: the same tree and inputs give the same digits. The step bound is what stops
 *    a runaway; the wall clock is only a backstop.
 *  - Nothing is silently zero. A missing input, a zero divisor, an overflow or an exhausted
 *    budget is a typed NOT_AVAILABLE with its reason, and it propagates until coalesce() is
 *    asked, in the formula itself, to supply a value.
 *  - Closed: inputs are read by key from a Map built here, never from an object that could
 *    carry a prototype, so "__proto__" or "constructor" are only ever absent keys.
 */
type Cell =
  | { k: 'num'; v: bigint }
  | { k: 'bool'; v: boolean }
  | { k: 'na'; reason: NotAvailableReason; metrics: string[] };

export type EvaluateOptions = {
  maxSteps?: number;
  maxMs?: number;
  now?: () => number;
};

class Budget extends Error {}

export function evaluateExpression(
  ast: ExprNode,
  inputs:
    | Readonly<Record<string, InputValue>>
    | ReadonlyMap<string, InputValue>,
  options: EvaluateOptions = {},
): EvaluationResult {
  const values = new Map<string, InputValue>(
    inputs instanceof Map
      ? inputs
      : Object.entries(inputs as Record<string, InputValue>),
  );
  const maxSteps = options.maxSteps ?? EXPRESSION_LIMITS.maxEvalSteps;
  const maxMs = options.maxMs ?? EXPRESSION_LIMITS.maxEvalMs;
  const now = options.now ?? (() => performance.now());
  const started = now();
  let steps = 0;

  const na = (reason: NotAvailableReason, metrics: string[] = []): Cell => ({
    k: 'na',
    reason,
    metrics,
  });

  const tick = () => {
    steps += 1;
    if (steps > maxSteps) throw new Budget();
    if (steps % 32 === 0 && now() - started > maxMs) throw new Budget();
  };

  const reference = (key: string): Cell => {
    const raw = values.get(key);
    if (raw === null || raw === undefined) return na('MISSING_INPUT', [key]);
    const fixed =
      typeof raw === 'number'
        ? fixedFromNumber(raw)
        : typeof raw === 'string'
          ? parseFixed(raw.trim())
          : null;
    if (fixed === null) return na('INVALID_INPUT', [key]);
    return { k: 'num', v: fixed };
  };

  const firstNa = (cells: Cell[]) =>
    cells.find((c): c is Extract<Cell, { k: 'na' }> => c.k === 'na');

  const num = (cell: Cell): bigint => {
    if (cell.k !== 'num') throw new Error('type error');
    return cell.v;
  };

  const checked = (v: bigint): Cell =>
    fxWithin(v) ? { k: 'num', v } : na('OVERFLOW');

  const run = (node: ExprNode): Cell => {
    tick();
    switch (node.t) {
      case 'num':
        return { k: 'num', v: parseFixed(node.v) as bigint };
      case 'ref':
        return reference(node.key);
      case 'neg': {
        const a = run(node.a);
        return a.k === 'na' ? a : { k: 'num', v: -num(a) };
      }
      case 'bin': {
        const a = run(node.a);
        const b = run(node.b);
        const missing = firstNa([a, b]);
        if (missing) return missing;
        const x = num(a);
        const y = num(b);
        switch (node.op) {
          case '+':
            return checked(fxAdd(x, y));
          case '-':
            return checked(fxSub(x, y));
          case '*':
            return checked(fxMul(x, y));
          case '/':
            return y === 0n ? na('DIVISION_BY_ZERO') : checked(fxDiv(x, y));
        }
      }
      // falls through is impossible: every op returns above
      case 'cmp': {
        const a = run(node.a);
        const b = run(node.b);
        const missing = firstNa([a, b]);
        if (missing) return missing;
        const x = num(a);
        const y = num(b);
        const v =
          node.op === '<'
            ? x < y
            : node.op === '<='
              ? x <= y
              : node.op === '>'
                ? x > y
                : node.op === '>='
                  ? x >= y
                  : node.op === '=='
                    ? x === y
                    : x !== y;
        return { k: 'bool', v };
      }
      case 'call': {
        if (node.fn === 'if') {
          const c = run(node.args[0]);
          if (c.k === 'na') return c;
          if (c.k !== 'bool') throw new Error('type error');
          return run(node.args[c.v ? 1 : 2]);
        }
        if (node.fn === 'coalesce') {
          let last: Cell | undefined;
          for (const arg of node.args) {
            const cell = run(arg);
            if (cell.k !== 'na') return cell;
            last = cell;
          }
          return last as Cell;
        }
        const cells = node.args.map(run);
        const missing = firstNa(cells);
        if (missing) return missing;
        const xs = cells.map(num);
        switch (node.fn) {
          case 'min':
            return { k: 'num', v: xs.reduce((m, v) => (v < m ? v : m)) };
          case 'max':
            return { k: 'num', v: xs.reduce((m, v) => (v > m ? v : m)) };
          case 'sum':
            return checked(xs.reduce(fxAdd, 0n));
          case 'avg': {
            const total = xs.reduce(fxAdd, 0n);
            if (!fxWithin(total)) return na('OVERFLOW');
            return { k: 'num', v: fxDiv(total, BigInt(xs.length) * 10n ** 9n) };
          }
          case 'ratio':
            return xs[1] === 0n
              ? na('DIVISION_BY_ZERO')
              : checked(fxDiv(xs[0], xs[1]));
          default:
            throw new Error('unreachable');
        }
      }
    }
  };

  try {
    const cell = run(ast);
    if (cell.k === 'na') {
      return {
        status: 'NOT_AVAILABLE',
        reason: cell.reason,
        metrics: [...new Set(cell.metrics)].sort(),
      };
    }
    if (cell.k === 'bool') {
      // The checker refuses this at publish; reaching it means an unchecked tree was evaluated.
      throw new Error('A formula must produce a number.');
    }
    return { status: 'VALUE', value: formatFixed(cell.v) };
  } catch (error) {
    if (error instanceof Budget) {
      return {
        status: 'NOT_AVAILABLE',
        reason: 'BUDGET_EXCEEDED',
        metrics: [],
      };
    }
    throw error;
  }
}
