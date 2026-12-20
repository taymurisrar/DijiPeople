/**
 * Typed access to the WP-10.S1 independent oracle and its fixtures. The oracle is
 * plain CommonJS on purpose (it must share no code with the engine), so the one
 * untyped boundary lives here instead of in every spec.
 */
export type Bracket = {
  min: string;
  max: string | null;
  employeeRate?: string | null;
  employerRate?: string | null;
  employeeFixed?: string | null;
  employerFixed?: string | null;
  minimumTax?: string | null;
  maximumTax?: string | null;
};

export type TaxExpected = {
  taxableBaseAfterExemption: string;
  employeeExact: string;
  employerExact: string;
  finalEmployeeExact: string;
  employeePersisted: string;
  employerPersisted: string;
};

export type TaxScenario = {
  id: string;
  hand: string;
  method: 'BRACKET' | 'PERCENTAGE' | 'FIXED' | 'FORMULA' | 'ZERO';
  taxableBase: string;
  brackets?: Bracket[];
  employeeRate?: string;
  employerRate?: string;
  fixedEmployee?: string;
  fixedEmployer?: string;
  formula?: { percent: string; plus?: string };
  exemption?: string;
  credit?: string;
  additionalTax?: string;
  expected: TaxExpected;
};

export type Persisted = { exact: string | null; persisted: string };
export type Totals = {
  gross: string;
  deductions: string;
  taxes: string;
  reimbursements: string;
  employer: string;
  net: string;
};

export interface OracleApi {
  expectedForScenario(
    scenario: Omit<TaxScenario, 'id' | 'hand' | 'expected'>,
  ): TaxExpected;
  prorationExpected(p: {
    base: string;
    divisorDays: number;
    days: string;
  }): Persisted;
  overtimeExpected(p: Record<string, string>): Persisted;
  totalsExpected(lines: Array<{ category: string; amount: string }>): Totals;
}

export interface GoldenFixtures {
  _meta: { status: string };
  taxScenarios: TaxScenario[];
  prorationScenarios: Array<{ id: string; expected: Persisted }>;
  overtimeScenarios: Array<{ id: string; expected: Persisted }>;
  totalsScenarios: Array<{ id: string; expected: Totals }>;
}

/* eslint-disable @typescript-eslint/no-require-imports */
export const oracle = require('./independent-oracle.cjs') as OracleApi;
export const golden =
  require('./payroll-golden.fixtures.json') as GoldenFixtures;
/* eslint-enable @typescript-eslint/no-require-imports */
