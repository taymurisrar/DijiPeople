'use strict';
/**
 * WP-10.S1 independent payroll oracle.
 *
 * This file deliberately imports NOTHING from services/api/src, Prisma or
 * decimal.js. It is a second implementation of the payroll arithmetic written
 * with BigInt rationals, so a defect in the engine's Decimal code path cannot
 * also be present here. Expected values in payroll-golden.fixtures.json were
 * produced by `node independent-oracle.cjs --write` and then re-checked by hand
 * for the scenarios named in the fixture "hand" field.
 *
 * Money rules stated once, here:
 *   - amounts are exact rationals until persistence;
 *   - persistence rounds to 2 decimal places, HALF AWAY FROM ZERO (this is what
 *     PostgreSQL numeric(12,2) does on INSERT, and is the rule the engine relies
 *     on implicitly today);
 *   - percentages are percent (8.5 means 8.5%);
 *   - no floating-point value is ever used to hold money.
 *
 * ALL RATES AND THRESHOLDS IN THE FIXTURES ARE ILLUSTRATIVE TEST PARAMETERS.
 * They are NOT verified Pakistan statutory values (see
 * docs/programs/dp-master/evidence/wp-10-s1-source-register.md).
 */

// ---- exact rational arithmetic on BigInt -----------------------------------
const abs = (a) => (a < 0n ? -a : a);
const gcd = (a, b) => {
  a = abs(a);
  b = abs(b);
  while (b) [a, b] = [b, a % b];
  return a || 1n;
};
function Q(n, d = 1n) {
  if (d === 0n) throw new Error('zero denominator');
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
}
const add = (x, y) => Q(x.n * y.d + y.n * x.d, x.d * y.d);
const sub = (x, y) => Q(x.n * y.d - y.n * x.d, x.d * y.d);
const mul = (x, y) => Q(x.n * y.n, x.d * y.d);
const div = (x, y) => Q(x.n * y.d, x.d * y.n);
const cmp = (x, y) => {
  const l = x.n * y.d;
  const r = y.n * x.d;
  return l < r ? -1 : l > r ? 1 : 0;
};
const ZERO = Q(0n);
const max = (x, y) => (cmp(x, y) >= 0 ? x : y);
const min = (x, y) => (cmp(x, y) <= 0 ? x : y);

/** Parse a decimal string ("1234.56", "-0.5", "7") exactly. */
function parse(str) {
  const s = String(str).trim();
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) throw new Error('not a decimal string: ' + s);
  const frac = m[3] || '';
  const n = BigInt(m[2] + frac) * (m[1] ? -1n : 1n);
  return Q(n, 10n ** BigInt(frac.length));
}

/** Round half away from zero to `places` decimals; returns a decimal string. */
function roundStr(x, places = 2) {
  const scale = 10n ** BigInt(places);
  const num = x.n * scale;
  const neg = num < 0n;
  const a = abs(num);
  // floor((2a + d) / (2d)) is round-half-up on the magnitude.
  const r = (2n * a + x.d) / (2n * x.d);
  return fmt(neg ? -r : r, places);
}
function fmt(scaled, places) {
  const neg = scaled < 0n;
  let s = abs(scaled)
    .toString()
    .padStart(places + 1, '0');
  const head = s.slice(0, s.length - places);
  const tail = s.slice(s.length - places);
  return (neg ? '-' : '') + head + (places ? '.' + tail : '');
}
/** Exact decimal string when the rational terminates within 12 places, else null. */
function exactStr(x) {
  let d = x.d;
  let twos = 0;
  let fives = 0;
  while (d % 2n === 0n) {
    d /= 2n;
    twos++;
  }
  while (d % 5n === 0n) {
    d /= 5n;
    fives++;
  }
  if (d !== 1n) return null;
  const places = Math.max(twos, fives);
  const scaled = (x.n * 10n ** BigInt(places)) / x.d;
  return fmt(scaled, places);
}
const pct = (amount, ratePercent) =>
  div(mul(amount, parse(ratePercent)), Q(100n));

// ---- tax bracket tables ----------------------------------------------------
/** Progressive: sum over every band of (min(base, max) - min) * rate. */
function progressive(base, brackets, side) {
  let total = ZERO;
  for (const b of brackets) {
    const lo = parse(b.min);
    if (cmp(base, lo) <= 0) continue;
    const hi = b.max === null ? base : min(base, parse(b.max));
    const rate = b[side + 'Rate'];
    if (rate == null) continue;
    total = add(total, pct(sub(hi, lo), rate));
  }
  return total;
}
/** Base-plus-excess: fixed + (base - excessOver) * rate, for the band that contains base. */
function baseExcess(base, brackets, side) {
  const band = brackets.find(
    (b) =>
      cmp(base, parse(b.min)) >= 0 &&
      (b.max === null || cmp(base, parse(b.max)) < 0),
  );
  if (!band) return null;
  const fixed = band[side + 'Fixed'];
  const over =
    band.excessOver != null ? parse(band.excessOver) : parse(band.min);
  const rate = band[side + 'Rate'] == null ? '0' : band[side + 'Rate'];
  return add(parse(fixed), pct(sub(base, over), rate));
}

function evaluate(scn) {
  const base = parse(scn.taxableBase);
  const out = { employee: ZERO, employer: ZERO };
  if (scn.method === 'ZERO') return out;
  if (scn.method === 'PERCENTAGE') {
    out.employee = pct(base, scn.employeeRate || '0');
    out.employer = pct(base, scn.employerRate || '0');
  } else if (scn.method === 'FIXED') {
    out.employee = parse(scn.fixedEmployee || '0');
    out.employer = parse(scn.fixedEmployer || '0');
  } else if (scn.method === 'FORMULA') {
    // taxableBase * factor [+ fixed]; factor expressed as percent in the fixture.
    out.employee = add(
      pct(base, scn.formula.percent),
      parse(scn.formula.plus || '0'),
    );
  } else if (scn.method === 'BRACKET') {
    const useBaseExcess = scn.brackets.every((b) => b.employeeFixed != null);
    const calc = (side) => {
      if (useBaseExcess) return baseExcess(base, scn.brackets, side);
      return progressive(base, scn.brackets, side);
    };
    const e = calc('employee');
    if (e === null) return { error: 'NO_BRACKET' };
    let emp = e;
    const band = scn.brackets.find(
      (b) =>
        cmp(base, parse(b.min)) >= 0 &&
        (b.max === null || cmp(base, parse(b.max)) < 0),
    );
    if (band && band.minimumTax != null) emp = max(emp, parse(band.minimumTax));
    if (band && band.maximumTax != null) emp = min(emp, parse(band.maximumTax));
    out.employee = emp;
    const hasEmployer = scn.brackets.some(
      (b) => b.employerRate != null || b.employerFixed != null,
    );
    if (hasEmployer) {
      const er = scn.brackets.every((b) => b.employerFixed != null)
        ? baseExcess(base, scn.brackets, 'employer')
        : progressive(base, scn.brackets, 'employer');
      out.employer = er === null ? ZERO : er;
    }
  } else {
    throw new Error('unknown method ' + scn.method);
  }
  return out;
}

/** Line-level credit/exemption/additional handling, mirroring the stated policy. */
function applyProfile(scn, calc) {
  const exemption = parse(scn.exemption || '0');
  const credit = parse(scn.credit || '0');
  const additional = parse(scn.additionalTax || '0');
  return { exemption, credit, additional };
}

function expectedForScenario(scn) {
  const prof = applyProfile(scn);
  const rawBase = parse(scn.taxableBase);
  const base = max(ZERO, sub(rawBase, prof.exemption));
  const calcScn = { ...scn, taxableBase: exactStr(base) };
  const calc = evaluate(calcScn);
  if (calc.error) return { error: calc.error };
  const finalEmployee = max(
    ZERO,
    add(sub(calc.employee, prof.credit), prof.additional),
  );
  return {
    taxableBaseAfterExemption: exactStr(base),
    employeeExact: exactStr(calc.employee),
    employerExact: exactStr(calc.employer),
    finalEmployeeExact: exactStr(finalEmployee),
    employeePersisted: roundStr(finalEmployee, 2),
    employerPersisted: roundStr(calc.employer, 2),
  };
}

// ---- proration / deductions (exact rationals, persisted at 2dp) ------------
function prorationExpected(p) {
  const base = parse(p.base);
  const daily = div(base, Q(BigInt(p.divisorDays)));
  const amount = mul(daily, parse(p.days));
  return { exact: exactStr(amount), persisted: roundStr(amount, 2) };
}
function overtimeExpected(p) {
  const hourly = div(
    parse(p.base),
    mul(parse(p.payableDays), parse(p.hoursPerDay)),
  );
  const amount = mul(mul(hourly, parse(p.multiplier)), parse(p.hours));
  return { exact: exactStr(amount), persisted: roundStr(amount, 2) };
}
/** Net of a line-item list using the PERSISTED (2dp) amounts, the invariant a payslip must satisfy. */
function totalsExpected(lines) {
  let gross = ZERO;
  let ded = ZERO;
  let tax = ZERO;
  let reimb = ZERO;
  let employer = ZERO;
  for (const l of lines) {
    const amt = parse(roundStr(parse(l.amount), 2));
    if (l.category === 'EARNING' || l.category === 'ALLOWANCE')
      gross = add(gross, amt);
    else if (l.category === 'DEDUCTION') ded = add(ded, abs1(amt));
    else if (l.category === 'TAX') tax = add(tax, abs1(amt));
    else if (l.category === 'REIMBURSEMENT') reimb = add(reimb, amt);
    else if (l.category === 'EMPLOYER_CONTRIBUTION')
      employer = add(employer, amt);
  }
  const net = sub(sub(sub(add(gross, reimb), ded), tax), ZERO);
  return {
    gross: roundStr(gross),
    deductions: roundStr(ded),
    taxes: roundStr(tax),
    reimbursements: roundStr(reimb),
    employer: roundStr(employer),
    net: roundStr(net),
  };
}
const abs1 = (q) => (q.n < 0n ? Q(-q.n, q.d) : q);

module.exports = {
  parse,
  roundStr,
  exactStr,
  expectedForScenario,
  prorationExpected,
  overtimeExpected,
  totalsExpected,
};

if (require.main === module) {
  const fs = require('node:fs');
  const path = require('node:path');
  const file = path.join(__dirname, 'payroll-golden.fixtures.json');
  const fx = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const s of fx.taxScenarios) s.expected = expectedForScenario(s);
  for (const s of fx.prorationScenarios) s.expected = prorationExpected(s);
  for (const s of fx.overtimeScenarios) s.expected = overtimeExpected(s);
  for (const s of fx.totalsScenarios) s.expected = totalsExpected(s.lines);
  if (process.argv.includes('--write')) {
    fs.writeFileSync(file, JSON.stringify(fx, null, 2) + '\n');
    console.log('wrote', file);
  } else {
    console.log(JSON.stringify(fx, null, 2));
  }
}
