import {
  checkExpression,
  dim,
  evaluateExpression,
  parseExpression,
  EXPRESSION_LIMITS,
  type ExprNode,
  type InputValue,
  type MetricCatalogue,
} from './index';
import {
  formatFixed,
  fxAdd,
  fxDiv,
  fxMul,
  fxSub,
  parseFixed,
} from './fixed-point';

/*
 * Property tests for the controlled-expression engine, driven by a seeded generator so every
 * run is the same run (no new dependency, and a failure can be replayed from its seed).
 */
function rng(seed: number) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) =>
    lo + Math.floor(next() * (hi - lo + 1));
  const pick = <T>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];
  return { next, int, pick };
}

const METRICS = ['m.a', 'm.b', 'm.c', 'm.d'];
const CATALOGUE: MetricCatalogue = new Map(
  METRICS.map((k) => [k, { dimensions: dim({}), financial: false }]),
);

type Gen = ReturnType<typeof rng>;

/** A source text for a random well-formed expression over plain numbers. */
function genSource(g: Gen, depth: number, allowCoalesce: boolean): string {
  if (depth <= 0 || g.next() < 0.25) {
    return g.next() < 0.5
      ? g.pick(METRICS)
      : `${g.int(0, 1000)}${g.next() < 0.4 ? `.${g.int(0, 999999)}` : ''}`;
  }
  const sub = () => genSource(g, depth - 1, allowCoalesce);
  switch (g.int(0, allowCoalesce ? 8 : 6)) {
    case 0:
      return `(${sub()} + ${sub()})`;
    case 1:
      return `(${sub()} - ${sub()})`;
    case 2:
      return `(${sub()} * ${sub()})`;
    case 3:
      return `(${sub()} / ${sub()})`;
    case 4:
      return `${g.pick(['min', 'max', 'sum', 'avg'])}(${sub()}, ${sub()}, ${sub()})`;
    case 5:
      return `ratio(${sub()}, ${sub()})`;
    case 6:
      return `if(${sub()} ${g.pick(['<', '<=', '>', '>=', '==', '!='])} ${sub()}, ${sub()}, ${sub()})`;
    case 7:
      return `coalesce(${sub()}, ${sub()})`;
    default:
      return `-${sub()}`;
  }
}

function genInputs(g: Gen, withMissing: boolean): Record<string, InputValue> {
  const out: Record<string, InputValue> = {};
  for (const k of METRICS) {
    const roll = g.next();
    if (withMissing && roll < 0.15) continue;
    if (withMissing && roll < 0.25) out[k] = null;
    else if (roll < 0.3) out[k] = 0;
    else out[k] = g.int(-500, 500) / 8;
  }
  return out;
}

function nodes(n: ExprNode): number {
  switch (n.t) {
    case 'num':
    case 'ref':
      return 1;
    case 'neg':
      return 1 + nodes(n.a);
    case 'bin':
    case 'cmp':
      return 1 + nodes(n.a) + nodes(n.b);
    case 'call':
      return 1 + n.args.reduce((s, a) => s + nodes(a), 0);
  }
}

const SEEDS = Array.from({ length: 300 }, (_, i) => 1000 + i);

describe('expression engine: properties', () => {
  it('generated expressions parse, check and evaluate without ever throwing', () => {
    let evaluated = 0;
    for (const seed of SEEDS) {
      const g = rng(seed);
      const source = genSource(g, g.int(1, 5), true);
      if (source.length > EXPRESSION_LIMITS.maxSourceLength) continue;
      const parsed = parseExpression(source);
      if (!parsed.ok) {
        // The only legitimate refusals of a well-formed formula are the size bounds.
        expect(['EXPRESSION_TOO_LARGE', 'EXPRESSION_TOO_DEEP']).toContain(
          parsed.problems[0].code,
        );
        continue;
      }
      expect(nodes(parsed.ast)).toBeLessThanOrEqual(EXPRESSION_LIMITS.maxNodes);
      expect(parsed.ast.depth).toBeLessThanOrEqual(EXPRESSION_LIMITS.maxDepth);
      const checked = checkExpression(parsed.ast, CATALOGUE);
      if (!checked.ok) continue; // a bare comparison root, for instance
      const result = evaluateExpression(parsed.ast, genInputs(g, true));
      expect(['VALUE', 'NOT_AVAILABLE']).toContain(result.status);
      if (result.status === 'VALUE') {
        expect(result.value).toMatch(/^-?\d+(\.\d{1,9})?$/);
        expect(result.value).not.toBe('-0');
      }
      evaluated += 1;
    }
    expect(evaluated).toBeGreaterThan(150);
  });

  it('is deterministic for the same tree and inputs', () => {
    for (const seed of SEEDS.slice(0, 120)) {
      const g = rng(seed);
      const parsed = parseExpression(genSource(g, 4, true));
      if (!parsed.ok) continue;
      const inputs = genInputs(g, true);
      const a = evaluateExpression(parsed.ast, inputs);
      const b = evaluateExpression(
        JSON.parse(JSON.stringify(parsed.ast)) as ExprNode,
        inputs,
      );
      expect(b).toEqual(a);
    }
  });

  it('never produces a value from a missing input without coalesce', () => {
    for (const seed of SEEDS.slice(0, 200)) {
      const g = rng(seed);
      // Every metric appears in a plain sum, so a single missing input must surface.
      const body = genSource(g, 3, false);
      const source = `${body} + m.a + m.b + m.c + m.d`;
      const parsed = parseExpression(source);
      if (!parsed.ok) continue;
      const inputs = genInputs(g, false);
      const dropped = g.pick(METRICS);
      delete inputs[dropped];
      const r = evaluateExpression(parsed.ast, inputs);
      expect(r.status).toBe('NOT_AVAILABLE');
    }
  });

  it('never turns a zero divisor into a number', () => {
    for (const seed of SEEDS.slice(0, 120)) {
      const g = rng(seed);
      const numerator = genSource(g, 3, false);
      const inputs = genInputs(g, false);
      const source = `(${numerator}) / (m.a - m.a)`;
      const parsed = parseExpression(source);
      if (!parsed.ok) continue;
      const r = evaluateExpression(parsed.ast, inputs);
      expect(r.status).toBe('NOT_AVAILABLE');
      if (r.status === 'NOT_AVAILABLE') {
        expect(['DIVISION_BY_ZERO', 'OVERFLOW', 'MISSING_INPUT']).toContain(
          r.reason,
        );
      }
    }
  });

  it('fixed-point arithmetic obeys the laws it promises', () => {
    const g = rng(7);
    for (let i = 0; i < 400; i += 1) {
      const a = BigInt(g.int(-1_000_000, 1_000_000)) * 1_000n;
      const b = BigInt(g.int(-1_000_000, 1_000_000)) * 1_000n;
      const c = BigInt(g.int(1, 1_000_000)) * 1_000_000_000n;
      expect(fxAdd(a, b)).toBe(fxAdd(b, a));
      expect(fxSub(fxAdd(a, b), b)).toBe(a);
      expect(fxMul(a, b)).toBe(fxMul(b, a));
      // Whole-number multiplication then division by the same whole number is exact.
      expect(fxDiv(fxMul(a, c), c)).toBe(a);
      expect(parseFixed(formatFixed(a))).toBe(a);
    }
  });

  it('decimal sums do not drift the way floating point does', () => {
    let total = 0n;
    for (let i = 0; i < 1000; i += 1)
      total = fxAdd(total, parseFixed('0.1') as bigint);
    expect(formatFixed(total)).toBe('100');
    const parsed = parseExpression(
      Array.from({ length: 10 }, () => '0.1').join(' + '),
    );
    expect(parsed.ok && evaluateExpression(parsed.ast, {})).toEqual({
      status: 'VALUE',
      value: '1',
    });
  });

  it('arbitrary garbage never throws and never evaluates as code', () => {
    const alphabet =
      'abcxyz0189 .,()+-*/<>=!_"\'`;\\\n\t$@#%^&|~?:{}[]\u202e\u200b\u0430\u00e9\ud83d\ude00';
    for (const seed of SEEDS) {
      const g = rng(seed);
      const length = g.int(0, 60);
      let text = '';
      for (let i = 0; i < length; i += 1)
        text += alphabet[g.int(0, alphabet.length - 1)];
      const r = parseExpression(text);
      if (r.ok) {
        const out = evaluateExpression(r.ast, genInputs(g, true));
        expect(['VALUE', 'NOT_AVAILABLE']).toContain(out.status);
      } else {
        expect(r.problems.length).toBeGreaterThan(0);
        expect(r.problems[0].code).toMatch(/^EXPRESSION_/);
      }
    }
  });

  it.each([
    'constructor',
    '__proto__',
    'prototype',
    'toString',
    'hasOwnProperty',
    'process.exit',
    'globalThis',
    'require',
    'a.constructor.constructor',
  ])('does not reach anything by the name %s', (name) => {
    const parsed = parseExpression(name);
    if (parsed.ok) {
      // Plain names parse as metric references; the checker's allow-list is what refuses them.
      expect(checkExpression(parsed.ast, CATALOGUE).ok).toBe(false);
      expect(evaluateExpression(parsed.ast, {}).status).toBe('NOT_AVAILABLE');
    } else {
      expect(parsed.problems[0].code).toBe('EXPRESSION_NAME');
    }
  });

  it('refuses huge expressions quickly', () => {
    const started = Date.now();
    for (const shape of [
      '1+'.repeat(1500) + '1',
      'min('.repeat(500),
      '('.repeat(1900),
      'a.'.repeat(900),
      `${'1,'.repeat(900)}1`,
    ]) {
      const r = parseExpression(shape);
      expect(r.ok).toBe(false);
    }
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
