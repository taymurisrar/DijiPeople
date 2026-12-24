import type { ExprNode, ExpressionProblem } from './expression.types';

/*
 * DP-MASTER WP-31.S1. Type and unit checking, run at publish time so a formula that mixes
 * minutes with a headcount is refused with a message the author can act on, never discovered
 * on the first evaluation. Units are dimension exponents; a bare number adapts to the unit it
 * is added to or compared with, so "headcount + 1" is allowed and "minutes + headcount" is not.
 */
export const BASE_DIMENSIONS = ['count', 'minutes', 'currency'] as const;
export type Dimensions = Record<(typeof BASE_DIMENSIONS)[number], number>;

export type MetricUnitInfo = {
  dimensions: Dimensions;
  /** True when the value is money; a formula using one is a financial formula. */
  financial: boolean;
};
export type MetricCatalogue = ReadonlyMap<string, MetricUnitInfo>;

export const NO_DIMENSIONS: Dimensions = { count: 0, minutes: 0, currency: 0 };
export const dim = (partial: Partial<Dimensions>): Dimensions => ({
  ...NO_DIMENSIONS,
  ...partial,
});

const same = (a: Dimensions, b: Dimensions) =>
  BASE_DIMENSIONS.every((d) => a[d] === b[d]);
const combine = (a: Dimensions, b: Dimensions, sign: 1 | -1): Dimensions => ({
  count: a.count + sign * b.count,
  minutes: a.minutes + sign * b.minutes,
  currency: a.currency + sign * b.currency,
});

export function describeDimensions(d: Dimensions): string {
  const parts = BASE_DIMENSIONS.filter((k) => d[k] !== 0).map((k) =>
    d[k] === 1 ? k : `${k}^${d[k]}`,
  );
  return parts.length ? parts.join(' x ') : 'a plain number';
}

type Typed =
  | { type: 'number'; dims: Dimensions; literal: boolean }
  | { type: 'boolean' };

export type CheckResult =
  | {
      ok: true;
      dims: Dimensions;
      metrics: string[];
      financial: boolean;
    }
  | { ok: false; problems: ExpressionProblem[] };

export function checkExpression(
  ast: ExprNode,
  catalogue: MetricCatalogue,
): CheckResult {
  const problems: ExpressionProblem[] = [];
  const metrics = new Set<string>();
  let financial = false;
  const add = (code: string, message: string, position: number) => {
    if (problems.length < 20) problems.push({ code, message, position });
  };
  const bad: Typed = { type: 'number', dims: NO_DIMENSIONS, literal: false };

  const numberOf = (node: ExprNode): Extract<Typed, { type: 'number' }> => {
    const t = visit(node);
    if (t.type === 'boolean') {
      add(
        'EXPRESSION_TYPE',
        'A comparison cannot be used as a number.',
        node.pos,
      );
      return bad;
    }
    return t;
  };

  /** Operands of a sum, comparison or aggregate must share a unit; bare numbers adapt. */
  const unify = (
    nodes: ExprNode[],
    what: string,
    pos: number,
  ): Extract<Typed, { type: 'number' }> => {
    const typed = nodes.map(numberOf);
    const anchor = typed.find((t) => !t.literal) ?? typed[0];
    for (let i = 0; i < typed.length; i += 1) {
      const t = typed[i];
      if (!t.literal && !same(t.dims, anchor.dims)) {
        add(
          'EXPRESSION_UNIT',
          `${what} needs the same unit on every value, but found ${describeDimensions(anchor.dims)} and ${describeDimensions(t.dims)}.`,
          nodes[i].pos ?? pos,
        );
        break;
      }
    }
    return {
      type: 'number',
      dims: anchor.dims,
      literal: typed.every((t) => t.literal),
    };
  };

  const visit = (node: ExprNode): Typed => {
    switch (node.t) {
      case 'num':
        return { type: 'number', dims: NO_DIMENSIONS, literal: true };
      case 'ref': {
        const info = catalogue.get(node.key);
        if (!info) {
          add(
            'EXPRESSION_UNKNOWN_METRIC',
            `"${node.key}" is not an available metric.`,
            node.pos,
          );
          return bad;
        }
        metrics.add(node.key);
        if (info.financial) financial = true;
        return { type: 'number', dims: info.dimensions, literal: false };
      }
      case 'neg':
        return numberOf(node.a);
      case 'bin': {
        if (node.op === '+' || node.op === '-') {
          return unify([node.a, node.b], `"${node.op}"`, node.pos);
        }
        const a = numberOf(node.a);
        const b = numberOf(node.b);
        return {
          type: 'number',
          dims: combine(a.dims, b.dims, node.op === '*' ? 1 : -1),
          literal: a.literal && b.literal,
        };
      }
      case 'cmp':
        unify([node.a, node.b], 'A comparison', node.pos);
        return { type: 'boolean' };
      case 'call': {
        switch (node.fn) {
          case 'min':
          case 'max':
          case 'sum':
          case 'avg':
            return unify(node.args, `${node.fn}()`, node.pos);
          case 'coalesce':
            return unify(node.args, 'coalesce()', node.pos);
          case 'ratio': {
            const a = numberOf(node.args[0]);
            const b = numberOf(node.args[1]);
            return {
              type: 'number',
              dims: combine(a.dims, b.dims, -1),
              literal: a.literal && b.literal,
            };
          }
          case 'if': {
            const c = visit(node.args[0]);
            if (c.type !== 'boolean') {
              add(
                'EXPRESSION_TYPE',
                'The first value of if() must be a comparison.',
                node.args[0].pos,
              );
            }
            return unify([node.args[1], node.args[2]], 'if()', node.pos);
          }
        }
      }
    }
  };

  const root = visit(ast);
  if (root.type === 'boolean') {
    add(
      'EXPRESSION_TYPE',
      'A formula must produce a number; wrap the comparison in if().',
      ast.pos,
    );
  }
  if (problems.length > 0 || root.type !== 'number') {
    return { ok: false, problems };
  }
  return {
    ok: true,
    dims: root.dims,
    metrics: [...metrics].sort(),
    financial,
  };
}
