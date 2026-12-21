import { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { PayrollRunService } from './payroll-run.service';

/**
 * ITEM-0262: a tax line's `sourceId` is a tax rule id; the run page used to print
 * its first eight characters. The read model now names the rule, resolved inside
 * the caller's tenant in one query, and leaves every other source unlabelled.
 */
describe('PayrollRunService source labels', () => {
  const user = { tenantId: 'tenant-1', userId: 'user-1' } as AuthenticatedUser;
  const dec = (value: number) => new Prisma.Decimal(value);

  function line(
    id: string,
    sourceType: string | null,
    sourceId: string | null,
  ) {
    return {
      id,
      sourceType,
      sourceId,
      label: id,
      quantity: null,
      rate: null,
      amount: dec(1),
      reportingAmount: null,
      exchangeRate: null,
    };
  }

  function build(taxRules: Array<{ id: string; name: string }>) {
    const taxRule = { findMany: jest.fn().mockResolvedValue(taxRules) };
    const run = {
      id: 'run-1',
      tenantId: 'tenant-1',
      employees: [
        {
          id: 'pre-1',
          grossEarnings: dec(1),
          totalDeductions: dec(0),
          totalTaxes: dec(0),
          totalReimbursements: dec(0),
          employerContributions: dec(0),
          netPay: dec(1),
          exchangeRate: null,
          grossEarningsReporting: null,
          totalDeductionsReporting: null,
          totalTaxesReporting: null,
          totalReimbursementsReporting: null,
          employerContributionsReporting: null,
          netPayReporting: null,
          lineItems: [
            line('tax', 'TAX', 'rule-1'),
            line('other-tenant-tax', 'TAX', 'rule-foreign'),
            line('loan', 'LOAN', 'installment-9'),
            line('none', null, null),
          ],
        },
      ],
    };
    const prisma = {
      payrollRun: { findFirst: jest.fn().mockResolvedValue(run) },
      taxRule,
    } as unknown as PrismaService;
    const service = new PayrollRunService(
      prisma,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { getPayrollSettings: jest.fn() } as never,
      { allocate: jest.fn() } as never,
      { lockRate: jest.fn(), convert: jest.fn() } as never,
    );
    return { service, taxRule };
  }

  it('names a tax line by its rule, inside the tenant, in one query', async () => {
    const { service, taxRule } = build([{ id: 'rule-1', name: 'Income Tax' }]);

    const result = await service.getPayrollRun(user, 'run-1');

    const labels = Object.fromEntries(
      result.employees[0].lineItems.map((l) => [l.id, l.sourceLabel]),
    );
    expect(labels.tax).toBe('Income Tax');
    // A rule the tenant cannot resolve stays unlabelled; no id is substituted.
    expect(labels['other-tenant-tax']).toBeNull();
    expect(labels.loan).toBeNull();
    expect(labels.none).toBeNull();
    expect(taxRule.findMany).toHaveBeenCalledTimes(1);
    const args = taxRule.findMany.mock.calls[0][0] as {
      where: { tenantId: string; id: { in: string[] } };
    };
    expect(args.where.tenantId).toBe('tenant-1');
    expect(args.where.id.in.sort()).toEqual(['rule-1', 'rule-foreign']);
  });

  it('does not query tax rules when no line points at one', async () => {
    const { service, taxRule } = build([]);
    const prisma = (service as unknown as { prisma: PrismaService }).prisma;
    (prisma.payrollRun.findFirst as jest.Mock).mockResolvedValue({
      id: 'run-1',
      employees: [],
    });

    await service.getPayrollRun(user, 'run-1');

    expect(taxRule.findMany).not.toHaveBeenCalled();
  });
});
