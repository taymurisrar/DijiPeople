/**
 * WP-10.S1 independent golden fixtures for the tax / contribution arithmetic.
 *
 * The expected values in test/fixtures/payroll-golden/payroll-golden.fixtures.json
 * were produced by test/fixtures/payroll-golden/independent-oracle.cjs, a
 * BigInt-rational implementation that shares no code with the engine and was
 * re-derived by hand for the scenarios named in each fixture's "hand" field.
 *
 * Every rate and threshold in the fixtures is an ILLUSTRATIVE test parameter,
 * not a verified Pakistan statutory value (docs/programs/dp-master/evidence/
 * wp-10-s1-source-register.md). This spec proves the arithmetic, not the law.
 */
import { Prisma, TaxCalculationMethod } from '@prisma/client';
import { calculateRuleAmounts } from './tax-calculation.service';
import {
  golden as fixtures,
  oracle,
  type TaxScenario,
} from '../../../test/fixtures/payroll-golden/golden';

type Fx = TaxScenario;

const D = (v: string | null | undefined) =>
  v === null || v === undefined ? null : new Prisma.Decimal(v);

function ruleFor(fx: Fx) {
  return {
    id: fx.id,
    code: fx.id,
    calculationMethod: TaxCalculationMethod[fx.method],
    employeeRate: D(fx.employeeRate),
    employerRate: D(fx.employerRate),
    fixedEmployeeAmount: D(fx.fixedEmployee),
    fixedEmployerAmount: D(fx.fixedEmployer),
    formulaExpression: fx.formula
      ? `taxableBase * ${fx.formula.percent}%` +
        (fx.formula.plus ? ` + ${fx.formula.plus}` : '')
      : null,
    brackets: (fx.brackets ?? []).map((b, i) => ({
      id: `${fx.id}-b${i}`,
      minAmount: D(b.min) as Prisma.Decimal,
      maxAmount: D(b.max),
      employeeRate: D(b.employeeRate),
      employerRate: D(b.employerRate),
      fixedEmployeeAmount: D(b.employeeFixed),
      fixedEmployerAmount: D(b.employerFixed),
      excessOver: null,
      minimumTax: D(b.minimumTax),
      maximumTax: D(b.maximumTax),
    })),
  } as unknown as Parameters<typeof calculateRuleAmounts>[0];
}

describe('WP-10.S1 golden fixtures: tax and contribution arithmetic', () => {
  const scenarios: Fx[] = fixtures.taxScenarios;

  it('carries at least ten independently computed Pakistan scenarios', () => {
    expect(scenarios.length).toBeGreaterThanOrEqual(10);
    expect(fixtures._meta.status).toBe('ILLUSTRATIVE_UNVERIFIED');
  });

  it('the committed expectations equal a fresh run of the independent oracle', () => {
    for (const fx of scenarios) {
      expect(oracle.expectedForScenario(fx)).toEqual(fx.expected);
    }
  });

  describe.each(scenarios.map((s) => [s.id, s] as const))('%s', (_id, fx) => {
    it(fx.hand, () => {
      const taxable = new Prisma.Decimal(fx.expected.taxableBaseAfterExemption);
      const result = calculateRuleAmounts(ruleFor(fx), taxable);
      expect(result.error).toBeNull();
      // Exact (unrounded) agreement with the independent oracle, as decimal strings.
      expect(result.employeeAmount.toString()).toBe(fx.expected.employeeExact);
      expect(result.employerAmount.toString()).toBe(fx.expected.employerExact);
      // Profile composition exactly as the service applies it (floor at 0).
      const final = Prisma.Decimal.max(
        new Prisma.Decimal(0),
        result.employeeAmount
          .minus(new Prisma.Decimal(fx.credit ?? '0'))
          .plus(new Prisma.Decimal(fx.additionalTax ?? '0')),
      );
      expect(final.toString()).toBe(fx.expected.finalEmployeeExact);
      // Persisted values: the engine leaves rounding to the database column
      // (Decimal(12,2), half away from zero). ROUND_HALF_UP on Decimal.js is that rule.
      expect(
        final.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2),
      ).toBe(fx.expected.employeePersisted);
      expect(
        result.employerAmount
          .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
          .toFixed(2),
      ).toBe(fx.expected.employerPersisted);
    });
  });

  it('proration, overtime and totals oracles are self-consistent with hand values', () => {
    const byId = <T>(list: Array<{ id: string; expected: T }>) =>
      Object.fromEntries(list.map((s) => [s.id, s.expected]));
    const p = byId(fixtures.prorationScenarios);
    expect(p['PK-P01'].persisted).toBe('8709.68');
    expect(p['PK-P05'].persisted).toBe('50.01');
    const o = byId(fixtures.overtimeScenarios);
    expect(o['PK-O01'].persisted).toBe('2812.50');
    const t = byId(fixtures.totalsScenarios);
    expect(t['PK-TOT01'].net).toBe('90300.25');
    // The invariant a payslip must satisfy: persisted lines add up to the persisted net.
    expect(t['PK-TOT02'].deductions).toBe('30.03');
    expect(t['PK-TOT02'].net).toBe('969.97');
  });
});
