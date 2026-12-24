import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module';
import { ROLE_KEYS } from '../src/common/constants/rbac-matrix';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { golden as fixtures, oracle } from './fixtures/payroll-golden/golden';

/**
 * WP-10.S1 payroll calculation against the independent oracle (HTTP, database).
 *
 * One run, three employees, one progressive tax rule. Every expected figure is
 * computed by test/fixtures/payroll-golden/independent-oracle.cjs (BigInt
 * rationals, no shared code with the engine). The slab values are ILLUSTRATIVE
 * test parameters, not verified Pakistan statutory rates.
 *
 * `it.failing` marks a defect recorded in S1: the test asserts the CORRECT
 * behaviour and passes only while the defect exists. When a later slice fixes
 * the defect, jest reports the unexpectedly passing test and the owner of that
 * fix flips it to a plain `it`. The preconditions of every failing test are
 * asserted in `beforeAll`/plain tests so a setup error cannot fake a "known
 * defect".
 *
 * EVIDENCE CLASS: database-backed HTTP integration, persisted rows verified.
 */
describeWithDatabase()(
  'Payroll calculation golden fixtures (e2e, HTTP)',
  () => {
    jest.setTimeout(300_000);

    let moduleRef: TestingModule;
    let app: INestApplication<App>;
    let prisma: PrismaService;
    let db: DbFixtures;
    let actors: HttpActors;
    let admin: HttpActor;
    let tenantId: string;
    let runId: string;
    const suffix = randomUUID().slice(0, 6);

    const ids = {} as Record<'a' | 'b' | 'c' | 'd' | 'e' | 'f', string>;

    const slabs = fixtures.taxScenarios.find(
      (s) => s.id === 'PK-T03',
    )!.brackets!;

    const lineOf = async (employeeId: string) => {
      const runEmployee = await prisma.payrollRunEmployee.findFirstOrThrow({
        where: { tenantId, payrollRunId: runId, employeeId },
        include: { lineItems: true },
      });
      return runEmployee;
    };
    const sum = (
      rows: Array<{ amount: { toFixed(places: number): string } }>,
    ) =>
      rows.reduce(
        (t, r) => t + BigInt(r.amount.toFixed(2).replace('.', '')),
        0n,
      );

    beforeAll(async () => {
      moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = moduleRef.createNestApplication();
      app.useGlobalPipes(
        new ValidationPipe({
          whitelist: true,
          transform: true,
          forbidNonWhitelisted: true,
        }),
      );
      await app.init();
      prisma = app.get(PrismaService);
      db = new DbFixtures(prisma, 'payroll-golden');
      actors = new HttpActors(app, suffix);

      const tenant = await db.createTenant('golden');
      tenantId = tenant.id;
      const organizationId = await db.createOrganization(tenantId);
      const unitId = await db.createBusinessUnit(tenantId, organizationId);
      admin = await actors.tenantUser(tenantId, unitId, 'golden');
      const role = await prisma.role.create({
        data: { tenantId, key: ROLE_KEYS.GLOBAL_ADMIN, name: 'Admin golden' },
        select: { id: true },
      });
      await prisma.userRole.create({
        data: { tenantId, userId: admin.id, roleId: role.id },
      });
      await prisma.currency.createMany({
        data: [
          { tenantId, name: 'Pakistani Rupee', code: 'PKR' },
          { tenantId, name: 'US Dollar', code: 'USD' },
        ],
      });
      // The tenant reporting currency defaults to USD, so a PKR run needs a rate.
      // 0.5 is an exact illustrative rate chosen so reporting figures are hand-checkable.
      await prisma.exchangeRateSnapshot.create({
        data: {
          tenantId,
          fromCurrency: 'PKR',
          toCurrency: 'USD',
          rate: '0.5',
          effectiveDate: new Date('2025-01-01'),
        },
      });

      // F sits on its own level so a FIXED_30_DAYS time policy applies to F only.
      const level = await prisma.employeeLevel.create({
        data: {
          tenantId,
          code: `GLD-L-${suffix}`,
          name: 'Golden level',
          rank: 1,
        },
        select: { id: true },
      });
      const levelId = level.id;
      const mkEmployee = async (key: 'a' | 'b' | 'c' | 'd' | 'e' | 'f') => {
        const e = await prisma.employee.create({
          data: {
            tenantId,
            employeeCode: `GLD-${key.toUpperCase()}-${suffix}`,
            firstName: 'Golden',
            lastName: key.toUpperCase(),
            phone: '000',
            hireDate: new Date('2024-01-01'),
            employeeLevelId: key === 'f' ? levelId : undefined,
          },
          select: { id: true },
        });
        ids[key] = e.id;
      };
      await mkEmployee('a');
      await mkEmployee('b');
      await mkEmployee('c');
      await mkEmployee('d');
      await mkEmployee('e');
      await mkEmployee('f');

      const basic = await prisma.payComponent.create({
        data: {
          tenantId,
          code: `BASIC-${suffix}`,
          name: 'Basic',
          componentType: 'EARNING',
          calculationMethod: 'FIXED',
          isTaxable: true,
        },
        select: { id: true },
      });
      const housing = await prisma.payComponent.create({
        data: {
          tenantId,
          code: `HOUSE-${suffix}`,
          name: 'Housing',
          componentType: 'ALLOWANCE',
          calculationMethod: 'FIXED',
          isTaxable: true,
        },
        select: { id: true },
      });
      const compensation = async (
        employeeId: string,
        baseAmount: string,
        withComponents: boolean,
        basicAmount = '100000.00',
        housingAmount: string | null = '20000.00',
      ) => {
        const history = await prisma.employeeCompensationHistory.create({
          data: {
            tenantId,
            employeeId,
            effectiveFrom: new Date('2025-01-01'),
            payFrequency: 'MONTHLY',
            currencyCode: 'PKR',
            baseAmount,
            status: 'ACTIVE',
          },
          select: { id: true },
        });
        if (!withComponents) return;
        const rows: Array<[string, string, number]> = [
          [basic.id, basicAmount, 1],
        ];
        if (housingAmount) rows.push([housing.id, housingAmount, 2]);
        for (const [component, amount, order] of rows) {
          await prisma.employeeCompensationComponent.create({
            data: {
              tenantId,
              compensationHistoryId: history.id,
              payComponentId: component,
              amount,
              calculatedAmount: amount,
              effectiveAmount: amount,
              calculationMethodSnapshot: 'FIXED',
              isTaxable: true,
              isRecurring: true,
              displayOrder: order,
            },
          });
        }
      };
      await compensation(ids.a, '120000.00', true);
      await compensation(ids.b, '120000.00', true);
      await compensation(ids.c, '80000.00', false);
      await compensation(ids.e, '120000.00', true);
      await compensation(ids.f, '100000.00', true, '100000.00', null);
      // D mirrors fixture PK-T14: taxable 75,250.55, exemption 10,000, credit 500, additional 25.
      await compensation(ids.d, '75250.55', true, '75250.55', null);
      await prisma.employeeTaxProfile.create({
        data: {
          tenantId,
          employeeId: ids.d,
          effectiveFrom: new Date('2025-01-01'),
          taxExemptionAmount: '10000',
          taxCreditAmount: '500',
          additionalTaxAmount: '25',
        },
      });

      const leaveType = await prisma.leaveType.create({
        data: {
          tenantId,
          name: 'Unpaid golden',
          code: `UNP-${suffix}`,
          category: 'UNPAID',
          isPaid: false,
        },
        select: { id: true },
      });
      // Fri 2026-01-09 .. Mon 2026-01-12: four calendar days, TWO working days.
      await prisma.leaveRequest.create({
        data: {
          tenantId,
          employeeId: ids.b,
          leaveTypeId: leaveType.id,
          startDate: new Date('2026-01-09'),
          endDate: new Date('2026-01-12'),
          totalDays: '2',
          status: 'APPROVED',
        },
      });

      // BUG-4795: E has a half-day leave and a leave that crosses the period start;
      // F has a 2-day leave under a FIXED_30_DAYS policy.
      const leaveE = (start: string, end: string, totalDays: string) =>
        prisma.leaveRequest.create({
          data: {
            tenantId,
            employeeId: ids.e,
            leaveTypeId: leaveType.id,
            startDate: new Date(start),
            endDate: new Date(end),
            totalDays,
            status: 'APPROVED',
          },
        });
      await leaveE('2026-01-14', '2026-01-14', '0.5');
      // 2025-12-30..2026-01-02 is four calendar days, three approved days; two
      // calendar days fall in January, so 3 * 2 / 4 = 1.5 days are deducted here.
      await leaveE('2025-12-30', '2026-01-02', '3');
      await prisma.leaveRequest.create({
        data: {
          tenantId,
          employeeId: ids.f,
          leaveTypeId: leaveType.id,
          startDate: new Date('2026-01-20'),
          endDate: new Date('2026-01-21'),
          totalDays: '2',
          status: 'APPROVED',
        },
      });
      await prisma.timePayrollPolicy.create({
        data: {
          tenantId,
          code: `GLD-TP-${suffix}`,
          name: 'Golden fixed 30',
          employeeLevelId: levelId,
          mode: 'ATTENDANCE_ONLY',
          detectNoShow: false,
          deductNoShow: false,
          prorationBasis: 'FIXED_30_DAYS',
          effectiveFrom: new Date('2025-01-01'),
        },
      });

      const rule = await prisma.taxRule.create({
        data: {
          tenantId,
          code: `GOLD-${suffix}`,
          name: 'Illustrative progressive',
          calculationMethod: 'BRACKET',
          taxType: 'INCOME_TAX',
          effectiveFrom: new Date('2025-01-01'),
        },
        select: { id: true },
      });
      for (const [i, b] of slabs.entries()) {
        await prisma.taxRuleBracket.create({
          data: {
            tenantId,
            taxRuleId: rule.id,
            sequence: (i + 1) * 10,
            minAmount: b.min,
            maxAmount: b.max,
            employeeRate: b.employeeRate,
          },
        });
      }
      // BUG-4798: a bracket that ended last year and one that starts next year.
      // Both overlap the live slabs, so a calculation that ignored bracket dates
      // would raise INVALID_TAX_BRACKETS or tax at 99% / 77%.
      await prisma.taxRuleBracket.createMany({
        data: [
          {
            tenantId,
            taxRuleId: rule.id,
            sequence: 90,
            minAmount: '0',
            maxAmount: '50000',
            employeeRate: '99',
            effectiveTo: new Date('2025-12-31'),
          },
          {
            tenantId,
            taxRuleId: rule.id,
            sequence: 95,
            minAmount: '0',
            employeeRate: '77',
            effectiveFrom: new Date('2027-01-01'),
          },
        ],
      });

      const calendar = await prisma.payrollCalendar.create({
        data: {
          tenantId,
          name: `Golden calendar ${suffix}`,
          frequency: 'MONTHLY',
          currencyCode: 'PKR',
        },
        select: { id: true },
      });
      const period = await prisma.payrollPeriod.create({
        data: {
          tenantId,
          payrollCalendarId: calendar.id,
          name: `Golden period ${suffix}`,
          periodStart: new Date('2026-01-01'),
          periodEnd: new Date('2026-01-31'),
        },
        select: { id: true },
      });
      const run = await prisma.payrollRun.create({
        data: { tenantId, payrollPeriodId: period.id, runNumber: 1 },
        select: { id: true },
      });
      runId = run.id;

      const res = await request(app.getHttpServer())
        .post(`/payroll/runs/${runId}/calculate`)
        .set('Authorization', `Bearer ${admin.token}`)
        .set('X-DijiPeople-App', 'web');
      expect({
        status: res.status,
        body: res.status < 300 ? '' : res.text,
      }).toEqual({ status: 201, body: '' });
    });

    afterAll(async () => {
      try {
        if (prisma && tenantId) {
          const where = { tenantId };
          await prisma.payrollRun.deleteMany({ where });
          await prisma.employeeTaxProfile.deleteMany({ where });
          await prisma.employee.deleteMany({ where });
        }
        await actors?.cleanup();
        await db?.cleanup();
      } finally {
        await app?.close();
      }
    });

    it('precondition: the run calculated all three employees', async () => {
      const run = await prisma.payrollRun.findFirstOrThrow({
        where: { id: runId, tenantId },
      });
      expect(run.status).toBe('CALCULATED');
      for (const key of ['a', 'b', 'c'] as const) {
        const re = await lineOf(ids[key]);
        expect(re.status).toBe('CALCULATED');
      }
    });

    it('A: gross, tax and net equal the independent oracle (illustrative slabs)', async () => {
      const expectedTax = oracle.expectedForScenario({
        method: 'BRACKET',
        taxableBase: '120000',
        brackets: slabs.map((b) => ({
          min: b.min,
          max: b.max,
          employeeRate: b.employeeRate,
        })),
      });
      const re = await lineOf(ids.a);
      const totals = oracle.totalsExpected([
        { category: 'EARNING', amount: '100000.00' },
        { category: 'ALLOWANCE', amount: '20000.00' },
        { category: 'TAX', amount: expectedTax.employeePersisted },
      ]);
      expect(expectedTax.employeePersisted).toBe('5500.00');
      expect(re.grossEarnings.toFixed(2)).toBe(totals.gross);
      expect(re.totalTaxes.toFixed(2)).toBe(totals.taxes);
      expect(re.netPay.toFixed(2)).toBe(totals.net);
      expect(re.totalDeductions.toFixed(2)).toBe('0.00');
    });

    it('D: tax profile exemption, credit and additional tax match fixture PK-T14', async () => {
      const fx = (
        fixtures.taxScenarios as Array<{
          id: string;
          expected: { employeePersisted: string };
        }>
      ).find((s) => s.id === 'PK-T14');
      const re = await lineOf(ids.d);
      expect(re.grossEarnings.toFixed(2)).toBe('75250.55');
      expect(re.totalTaxes.toFixed(2)).toBe(fx?.expected.employeePersisted); // 287.53
      expect(re.netPay.toFixed(2)).toBe('74963.02');
    });

    it('every employee: persisted line items add up to the persisted totals (payslip invariant)', async () => {
      for (const key of ['a', 'b', 'c', 'd', 'e', 'f'] as const) {
        const re = await lineOf(ids[key]);
        const lines = re.lineItems.map((l) => ({
          category: l.category,
          amount: l.amount.toString(),
        }));
        const expected = oracle.totalsExpected(lines);
        expect({
          gross: re.grossEarnings.toFixed(2),
          deductions: re.totalDeductions.toFixed(2),
          taxes: re.totalTaxes.toFixed(2),
          net: re.netPay.toFixed(2),
        }).toEqual({
          gross: expected.gross,
          deductions: expected.deductions,
          taxes: expected.taxes,
          net: expected.net,
        });
        expect(sum(re.lineItems.filter((l) => l.category === 'TAX'))).toBe(
          BigInt(expected.taxes.replace('.', '')),
        );
      }
    });

    it('B: unpaid leave is deducted, tax lines are tenant-scoped, no float artefacts', async () => {
      const re = await lineOf(ids.b);
      const leave = re.lineItems.filter((l) => l.sourceType === 'LEAVE');
      expect(leave).toHaveLength(1);
      expect(leave[0].category).toBe('DEDUCTION');
      expect(re.lineItems.every((l) => l.tenantId === tenantId)).toBe(true);
      for (const l of re.lineItems) {
        expect(l.amount.decimalPlaces()).toBeLessThanOrEqual(2);
      }
    });

    // ---- recorded defects: assert the CORRECT behaviour; pass while it is broken

    it('BUG-4795 unpaid leave honours LeaveRequest.totalDays (2 approved days, not 4 calendar days)', async () => {
      const re = await lineOf(ids.b);
      const leave = re.lineItems.find((l) => l.sourceType === 'LEAVE');
      const expected = oracle.prorationExpected({
        base: '120000',
        divisorDays: 31,
        days: '2',
      });
      expect(leave?.amount.toFixed(2)).toBe(expected.persisted); // 7741.94
    });

    it('BUG-4795 half day, cross-period leave and proration basis follow the oracle', async () => {
      const e = await lineOf(ids.e);
      const eLeave = e.lineItems
        .filter((l) => l.sourceType === 'LEAVE')
        .map((l) => ({ q: l.quantity?.toString(), a: l.amount.toFixed(2) }))
        .sort((x, y) => Number(x.q) - Number(y.q));
      const half = oracle.prorationExpected({
        base: '120000',
        divisorDays: 31,
        days: '0.5',
      });
      const cross = oracle.prorationExpected({
        base: '120000',
        divisorDays: 31,
        days: '1.5',
      });
      expect(eLeave).toEqual([
        { q: '0.5', a: half.persisted }, // 1935.48
        { q: '1.5', a: cross.persisted }, // 5806.45
      ]);
      const f = await lineOf(ids.f);
      const fLeave = f.lineItems.find((l) => l.sourceType === 'LEAVE');
      const fixed30 = oracle.prorationExpected({
        base: '100000',
        divisorDays: 30,
        days: '2',
      });
      expect(fLeave?.amount.toFixed(2)).toBe(fixed30.persisted); // 6666.67
    });

    it('BUG-4798 bracket effective dates select the slabs in force (expired and future brackets ignored)', async () => {
      const re = await lineOf(ids.a);
      expect(re.totalTaxes.toFixed(2)).toBe('5500.00');
      const invalid = await prisma.payrollException.count({
        where: {
          tenantId,
          payrollRunId: runId,
          errorType: 'INVALID_TAX_BRACKETS',
        },
      });
      expect(invalid).toBe(0);
    });

    it('BUG-4793 base-only compensation (no components) is taxed under an income-tax rule', async () => {
      const expected = oracle.expectedForScenario({
        method: 'BRACKET',
        taxableBase: '80000',
        brackets: slabs.map((b) => ({
          min: b.min,
          max: b.max,
          employeeRate: b.employeeRate,
        })),
      });
      const re = await lineOf(ids.c);
      expect(re.totalTaxes.toFixed(2)).toBe(expected.employeePersisted); // 1500.00
    });

    it('C: precondition for the defect above: a Base Compensation line exists and is the only earning', async () => {
      const re = await lineOf(ids.c);
      const earnings = re.lineItems.filter((l) => l.category === 'EARNING');
      expect(earnings).toHaveLength(1);
      expect(earnings[0].label).toBe('Base Compensation');
      expect(earnings[0].amount.toFixed(2)).toBe('80000.00');
    });

    it('BUG-4794 reporting-currency totals include the tax calculated after them (rate 0.5)', async () => {
      const re = await lineOf(ids.a);
      // rate 0.5: tax 5,500.00 -> 2,750.00; net 114,500.00 -> 57,250.00
      expect(re.totalTaxesReporting?.toFixed(2)).toBe('2750.00');
      expect(re.netPayReporting?.toFixed(2)).toBe('57250.00');
    });

    it('A: precondition for the reporting defect: rate 0.5 applied, tax exists', async () => {
      const re = await lineOf(ids.a);
      expect(re.totalTaxes.toFixed(2)).toBe('5500.00');
      expect(re.reportingCurrencyCode).toBe('USD');
      expect(re.grossEarningsReporting?.toFixed(2)).toBe('60000.00');
    });
  },
);
