import {
  dim,
  checkExpression,
  evaluateExpression,
  parseExpression,
  EXPRESSION_LIMITS,
  type ExprNode,
  type InputValue,
  type MetricCatalogue,
} from './index';
import {
  fixedFromNumber,
  formatFixed,
  fxDiv,
  fxMul,
  parseFixed,
} from './fixed-point';

const CATALOGUE: MetricCatalogue = new Map([
  ['a.count', { dimensions: dim({ count: 1 }), financial: false }],
  ['a.other', { dimensions: dim({ count: 1 }), financial: false }],
  ['a.minutes', { dimensions: dim({ minutes: 1 }), financial: false }],
  ['a.pct', { dimensions: dim({}), financial: false }],
  ['a.money', { dimensions: dim({ currency: 1 }), financial: true }],
]);

const parse = (source: string): ExprNode => {
  const r = parseExpression(source);
  if (!r.ok) throw new Error(`${source}: ${r.problems[0].message}`);
  return r.ast;
};
const run = (source: string, inputs: Record<string, InputValue> = {}) =>
  evaluateExpression(parse(source), inputs);
const value = (source: string, inputs: Record<string, InputValue> = {}) => {
  const r = run(source, inputs);
  if (r.status !== 'VALUE') throw new Error(`${source}: ${r.reason}`);
  return r.value;
};

describe('expression engine: parsing', () => {
  it('respects precedence and associativity', () => {
    expect(value('1 + 2 * 3')).toBe('7');
    expect(value('(1 + 2) * 3')).toBe('9');
    expect(value('10 - 4 - 3')).toBe('3');
    expect(value('8 / 2 / 2')).toBe('2');
    expect(value('-2 * -3')).toBe('6');
  });

  it.each([
    ['', 'EXPRESSION_SYNTAX'],
    ['   ', 'EXPRESSION_SYNTAX'],
    ['1 +', 'EXPRESSION_SYNTAX'],
    ['(1 + 2', 'EXPRESSION_SYNTAX'],
    ['1 2', 'EXPRESSION_SYNTAX'],
    ['1 = 2', 'EXPRESSION_OPERATOR'],
    ['1 < 2 < 3', 'EXPRESSION_SYNTAX'],
    ['foo(1)', 'EXPRESSION_FUNCTION'],
    ['min', 'EXPRESSION_FUNCTION'],
    ['ratio(1)', 'EXPRESSION_ARGUMENTS'],
    ['if(1, 2)', 'EXPRESSION_ARGUMENTS'],
    ['1.', 'EXPRESSION_NUMBER'],
    ['1.1234567891', 'EXPRESSION_NUMBER'],
    ['1234567890123456789', 'EXPRESSION_NUMBER'],
    ['a; b', 'EXPRESSION_CHARACTER'],
    ['`1`', 'EXPRESSION_CHARACTER'],
    ['"x"', 'EXPRESSION_CHARACTER'],
    ['a.b[0]', 'EXPRESSION_CHARACTER'],
  ])('refuses %j with %s', (source, code) => {
    const r = parseExpression(source);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems[0].code).toBe(code);
  });

  it('refuses non-text input', () => {
    for (const bad of [null, undefined, 5, {}, [], Symbol.iterator]) {
      expect(parseExpression(bad as unknown).ok).toBe(false);
    }
  });

  it('refuses prototype-pollution keys as metrics', () => {
    for (const key of [
      '__proto__',
      'constructor',
      'prototype',
      'a.__proto__',
      'constructor.prototype',
      'a.constructor.b',
    ]) {
      const r = parseExpression(key);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.problems[0].code).toBe('EXPRESSION_NAME');
    }
  });

  it('refuses unicode tricks instead of guessing', () => {
    for (const s of [
      '1 \u202e+ 2',
      '1\u200b + 2',
      '\uff11 + 2',
      'a\u0430.count',
      '1 + 2\u00a0',
      'caf\u00e9',
      '\ud83d\ude00',
      '1 +\u0000 2',
    ]) {
      const r = parseExpression(s);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.problems[0].code).toBe('EXPRESSION_CHARACTER');
    }
  });

  it('bounds length, node count and depth', () => {
    expect(
      parseExpression('1'.repeat(EXPRESSION_LIMITS.maxSourceLength + 1)).ok,
    ).toBe(false);
    const wide = `max(${Array.from({ length: 16 }, () => `min(${Array.from({ length: 16 }, () => '1').join(', ')})`).join(', ')})`;
    const tooWide = parseExpression(wide);
    expect(tooWide.ok).toBe(false);
    if (!tooWide.ok)
      expect(tooWide.problems[0].code).toBe('EXPRESSION_TOO_LARGE');
    const deep = `${'('.repeat(40)}1${')'.repeat(40)}`;
    const tooDeep = parseExpression(deep);
    expect(tooDeep.ok).toBe(false);
    if (!tooDeep.ok)
      expect(tooDeep.problems[0].code).toBe('EXPRESSION_TOO_DEEP');
    const minus = parseExpression(`${'-'.repeat(60)}1`);
    expect(minus.ok).toBe(false);
    const calls = parseExpression(`${'min('.repeat(40)}1${')'.repeat(40)}`);
    expect(calls.ok).toBe(false);
  });

  it('survives a hostile deep input without exhausting the stack', () => {
    for (const open of ['(', '-', 'min(', 'if(1<2,']) {
      const r = parseExpression(open.repeat(100000).slice(0, 1990));
      expect(r.ok).toBe(false);
    }
  });

  it('refuses a call with too many arguments', () => {
    const args = Array.from({ length: 17 }, () => '1').join(', ');
    const r = parseExpression(`sum(${args})`);
    expect(r.ok).toBe(false);
  });
});

describe('expression engine: evaluation', () => {
  it('does exact decimal arithmetic', () => {
    expect(value('0.1 + 0.2')).toBe('0.3');
    expect(value('1 / 3')).toBe('0.333333333');
    expect(value('2 / 3')).toBe('0.666666667');
    expect(value('-2 / 3')).toBe('-0.666666667');
    expect(value('0.1 * 3')).toBe('0.3');
    expect(value('100 * 1.1')).toBe('110');
  });

  it('implements the closed function library', () => {
    expect(value('min(3, 1, 2)')).toBe('1');
    expect(value('max(3, 1, 2)')).toBe('3');
    expect(value('sum(1, 2, 3.5)')).toBe('6.5');
    expect(value('avg(1, 2, 4)')).toBe('2.333333333');
    expect(value('ratio(1, 4)')).toBe('0.25');
    expect(value('coalesce(a.count, 7)')).toBe('7');
    expect(value('if(a.count > 2, 10, 20)', { 'a.count': 3 })).toBe('10');
    expect(value('if(a.count > 2, 10, 20)', { 'a.count': 2 })).toBe('20');
    expect(value('if(1 == 1, 1, 2)')).toBe('1');
    expect(value('if(1 != 1, 1, 2)')).toBe('2');
    expect(value('if(2 <= 2, 1, 2)')).toBe('1');
    expect(value('if(2 >= 3, 1, 2)')).toBe('2');
    expect(value('if(2 < 3, 1, 2)')).toBe('1');
  });

  it('turns a zero divisor into NOT_AVAILABLE, never zero', () => {
    for (const s of ['1 / 0', 'ratio(5, 0)', '1 / (2 - 2)', '5 + 1 / 0']) {
      expect(run(s)).toEqual({
        status: 'NOT_AVAILABLE',
        reason: 'DIVISION_BY_ZERO',
        metrics: [],
      });
    }
  });

  it('turns a missing input into NOT_AVAILABLE naming the metric', () => {
    expect(run('a.count + a.other', { 'a.count': 1 })).toEqual({
      status: 'NOT_AVAILABLE',
      reason: 'MISSING_INPUT',
      metrics: ['a.other'],
    });
    expect(run('a.count * 0')).toMatchObject({
      status: 'NOT_AVAILABLE',
      reason: 'MISSING_INPUT',
    });
    for (const missing of [null, undefined]) {
      expect(run('a.count', { 'a.count': missing }).status).toBe(
        'NOT_AVAILABLE',
      );
    }
  });

  it('keeps zero distinct from missing', () => {
    expect(value('a.count', { 'a.count': 0 })).toBe('0');
    expect(run('a.count', {}).status).toBe('NOT_AVAILABLE');
  });

  it('refuses invalid input values instead of coercing them', () => {
    for (const bad of [NaN, Infinity, 1e30, 'abc', '1e5', '', '0x10']) {
      expect(run('a.count', { 'a.count': bad })).toMatchObject({
        status: 'NOT_AVAILABLE',
        reason: 'INVALID_INPUT',
      });
    }
  });

  it('lets coalesce be the only way past a missing value', () => {
    expect(
      value('coalesce(ratio(a.count, a.other), 0)', {
        'a.count': 1,
        'a.other': 0,
      }),
    ).toBe('0');
    expect(run('coalesce(a.count, a.other)', {}).status).toBe('NOT_AVAILABLE');
  });

  it('only evaluates the chosen branch of if()', () => {
    expect(value('if(1 < 2, 5, 1 / 0)')).toBe('5');
    expect(run('if(a.count < 2, 5, 6)', {}).status).toBe('NOT_AVAILABLE');
  });

  it('reports overflow', () => {
    const r = run('999999999999999999 * 999999999999999999');
    expect(r).toMatchObject({ status: 'NOT_AVAILABLE', reason: 'OVERFLOW' });
    expect(run('sum(999999999999999999, 999999999999999999)')).toMatchObject({
      reason: 'OVERFLOW',
    });
  });

  it('ignores prototype keys supplied as inputs', () => {
    const polluted: Record<string, InputValue> = JSON.parse(
      '{"__proto__": {"a.count": 5}, "constructor": 3}',
    ) as Record<string, InputValue>;
    expect(run('a.count', polluted)).toMatchObject({
      status: 'NOT_AVAILABLE',
      reason: 'MISSING_INPUT',
    });
    expect(({} as Record<string, unknown>)['a.count']).toBeUndefined();
  });

  it('stops at the step budget deterministically', () => {
    const big = Array.from({ length: 60 }, () => '1').join(' + ');
    const ast = parse(big);
    const small = evaluateExpression(ast, {}, { maxSteps: 50 });
    expect(small).toEqual({
      status: 'NOT_AVAILABLE',
      reason: 'BUDGET_EXCEEDED',
      metrics: [],
    });
    expect(evaluateExpression(ast, {})).toEqual({
      status: 'VALUE',
      value: '60',
    });
  });

  it('stops at the wall-clock backstop', () => {
    let t = 0;
    const ast = parse(Array.from({ length: 60 }, () => '1').join(' + '));
    const r = evaluateExpression(ast, {}, { now: () => (t += 10), maxMs: 25 });
    expect(r).toMatchObject({
      status: 'NOT_AVAILABLE',
      reason: 'BUDGET_EXCEEDED',
    });
  });

  it('is deterministic', () => {
    const ast = parse('ratio(a.count, a.other) * 100 + avg(1, 2, 3)');
    const inputs = { 'a.count': 7, 'a.other': 9 };
    const first = evaluateExpression(ast, inputs);
    for (let i = 0; i < 20; i += 1) {
      expect(evaluateExpression(ast, inputs)).toEqual(first);
    }
  });

  it('formats and parses fixed point both ways', () => {
    for (const s of [
      '0',
      '1',
      '-1',
      '0.5',
      '-0.000000001',
      '123456789.123456789',
    ]) {
      expect(formatFixed(parseFixed(s) as bigint)).toBe(s);
    }
    expect(parseFixed('1.0000000001')).toBeNull();
    expect(fixedFromNumber(0.1 + 0.2)).toBe(parseFixed('0.3'));
    expect(fxMul(parseFixed('-1.5') as bigint, parseFixed('2') as bigint)).toBe(
      parseFixed('-3'),
    );
    expect(fxDiv(parseFixed('1') as bigint, parseFixed('-3') as bigint)).toBe(
      parseFixed('-0.333333333'),
    );
  });
});

describe('expression engine: type and unit checking', () => {
  const check = (source: string) => checkExpression(parse(source), CATALOGUE);
  const problem = (source: string) => {
    const r = check(source);
    return r.ok ? null : r.problems[0];
  };

  it('accepts matching units and derives the result unit', () => {
    const r = check('a.count + a.other');
    expect(r).toMatchObject({ ok: true, metrics: ['a.count', 'a.other'] });
    const ratio = check('ratio(a.count, a.other) * 100');
    expect(ratio.ok && ratio.dims).toEqual(dim({}));
    const speed = check('a.count / a.minutes');
    expect(speed.ok && speed.dims).toEqual(dim({ count: 1, minutes: -1 }));
  });

  it('lets a bare number adapt to the unit it meets', () => {
    expect(check('a.count + 1').ok).toBe(true);
    expect(check('if(a.minutes > 30, 1, 0)').ok).toBe(true);
    expect(check('max(a.count, 0)').ok).toBe(true);
  });

  it('rejects mixed units with a message that names both', () => {
    const p = problem('a.count + a.minutes');
    expect(p?.code).toBe('EXPRESSION_UNIT');
    expect(p?.message).toContain('count');
    expect(p?.message).toContain('minutes');
    expect(problem('min(a.count, a.minutes)')?.code).toBe('EXPRESSION_UNIT');
    expect(problem('a.count > a.minutes')?.code).toBe('EXPRESSION_UNIT');
    expect(problem('coalesce(a.count, a.money)')?.code).toBe('EXPRESSION_UNIT');
    expect(problem('if(1 < 2, a.count, a.minutes)')?.code).toBe(
      'EXPRESSION_UNIT',
    );
  });

  it('rejects unknown metrics', () => {
    expect(problem('a.nothing')?.code).toBe('EXPRESSION_UNKNOWN_METRIC');
    expect(problem('desktop.keystrokes + 1')?.code).toBe(
      'EXPRESSION_UNKNOWN_METRIC',
    );
  });

  it('rejects comparisons used as numbers and non-comparison conditions', () => {
    expect(problem('a.count > 1')?.code).toBe('EXPRESSION_TYPE');
    expect(problem('(a.count > 1) + 1')?.code).toBe('EXPRESSION_TYPE');
    expect(problem('if(a.count, 1, 2)')?.code).toBe('EXPRESSION_TYPE');
    expect(problem('-(1 < 2)')?.code).toBe('EXPRESSION_TYPE');
  });

  it('flags a formula that touches money as financial', () => {
    const r = check('a.money / a.count');
    expect(r.ok && r.financial).toBe(true);
    const plain = check('a.count');
    expect(plain.ok && plain.financial).toBe(false);
  });

  it('caps the number of problems it returns', () => {
    const group = (o: number) =>
      `sum(${Array.from({ length: 16 }, (_, i) => `x.u${o + i}`).join(', ')})`;
    const r = checkExpression(
      parse(`max(${[0, 16, 32, 48].map(group).join(', ')})`),
      CATALOGUE,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems.length).toBeLessThanOrEqual(20);
  });
});
