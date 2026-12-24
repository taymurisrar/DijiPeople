/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { Prisma } from '@prisma/client';
import { LoansService } from './loans.service';

const user: AuthenticatedUser = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  email: 'employee@example.com',
  roleIds: [],
  roleKeys: ['employee'],
  permissionKeys: ['employee-bank-accounts.read-own'],
};

describe('LoansService bank account security', () => {
  it('masks account identifiers in API responses', async () => {
    const prisma = {
      employee: {
        findFirst: jest.fn().mockResolvedValue({ id: 'employee-1' }),
      },
      employeeBankAccount: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'account-1',
            employeeId: 'employee-1',
            accountNumber: '1234567890',
            iban: 'QA001234567890123456789012345',
            bank: { id: 'bank-1', name: 'Bank' },
          },
        ]),
        count: jest.fn().mockResolvedValue(1),
      },
      $transaction: jest
        .fn()
        .mockImplementation((queries) => Promise.all(queries)),
    };
    const service = createService(prisma);

    const result = await service.listBankAccounts(user, '', {}, true);

    expect(result.items[0]?.accountNumber).toBe('******7890');
    expect(result.items[0]?.iban).toBe('*************************2345');
    expect(JSON.stringify(result)).not.toContain('1234567890');
  });

  it('rejects self-service access when no employee is linked', async () => {
    const prisma = {
      employee: { findFirst: jest.fn().mockResolvedValue(null) },
      employeeBankAccount: { findMany: jest.fn() },
      $transaction: jest.fn(),
    };
    const service = createService(prisma);

    await expect(service.listBankAccounts(user, '', {}, true)).rejects.toThrow(
      'No employee profile is linked to this user.',
    );
    expect(prisma.employeeBankAccount.findMany).not.toHaveBeenCalled();
  });
});

describe('LoansService approval routing', () => {
  it('passes the requested currency to approval-matrix resolution', async () => {
    const prisma = {
      loanRequest: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'loan-1',
          tenantId: 'tenant-1',
          employeeId: 'employee-1',
          loanPolicyId: 'policy-1',
          requestNumber: 'LN-1',
          requestedAmount: new Prisma.Decimal(12000),
          approvedAmount: null,
          monthlyDeduction: null,
          outstandingBalance: new Prisma.Decimal(12000),
          currencyCode: 'PKR',
          installmentCount: 6,
          requestedStartDate: new Date('2026-07-01'),
          status: 'DRAFT',
          employee: {},
          loanPolicy: null,
          installments: [],
        }),
      },
      employee: {
        findFirstOrThrow: jest.fn().mockResolvedValue({
          id: 'employee-1',
          userId: null,
          managerEmployeeId: null,
          departmentId: null,
          businessUnitId: null,
          employeeLevelId: null,
          manager: null,
          businessUnit: null,
        }),
      },
    };
    const approvalResolver = {
      resolveApprovalRoute: jest.fn().mockRejectedValue(new Error('stop')),
    };
    const service = createService(prisma, { approvalResolver });

    await expect(service.submit(user, 'loan-1')).rejects.toThrow('stop');
    expect(approvalResolver.resolveApprovalRoute).toHaveBeenCalledWith(
      expect.objectContaining({
        conditionContext: expect.objectContaining({
          amount: '12000',
          loanPolicyId: 'policy-1',
          currencyCode: 'PKR',
        }),
      }),
    );
  });
});

describe('LoansService.submit transactional workflow enqueue (WP-03.S6)', () => {
  function setup(opts: { enqueued: boolean; commitFails?: boolean }) {
    const loan = {
      id: 'loan-1',
      tenantId: 'tenant-1',
      employeeId: 'employee-1',
      loanPolicyId: 'policy-1',
      requestNumber: 'LN-1',
      requestedAmount: new Prisma.Decimal(12000),
      approvedAmount: null,
      monthlyDeduction: null,
      outstandingBalance: new Prisma.Decimal(12000),
      currencyCode: 'PKR',
      installmentCount: 6,
      requestedStartDate: new Date('2026-07-01'),
      status: 'DRAFT',
      employee: {},
      loanPolicy: null,
      installments: [],
    };
    const tx = {
      loanRequest: {
        update: jest.fn().mockResolvedValue({
          ...loan,
          status: 'SUBMITTED',
          updatedAt: new Date('2026-07-02T10:00:00Z'),
        }),
      },
    };
    const prisma = {
      loanRequest: { findFirst: jest.fn().mockResolvedValue(loan) },
      employee: {
        findFirstOrThrow: jest.fn().mockResolvedValue({
          id: 'employee-1',
          userId: null,
          managerEmployeeId: null,
          departmentId: null,
          businessUnitId: null,
          employeeLevelId: null,
          manager: null,
          businessUnit: null,
        }),
      },
      $transaction: jest.fn(async (cb: (t: unknown) => Promise<unknown>) => {
        const result = await cb(tx);
        if (opts.commitFails) throw new Error('commit failed');
        return result;
      }),
    };
    const notifications = {
      emit: jest.fn().mockResolvedValue({}),
      enqueueWorkflowEventInTransaction: jest
        .fn()
        .mockResolvedValue(opts.enqueued),
    };
    const service = createService(prisma, {
      approvalResolver: {
        resolveApprovalRoute: jest.fn().mockResolvedValue([]),
      },
      approvals: { createWorkflow: jest.fn().mockResolvedValue({}) },
      notifications,
    });
    return { service, tx, notifications };
  }

  it('writes the workflow event through the transaction client, then announces without re-dispatching', async () => {
    const { service, tx, notifications } = setup({ enqueued: true });
    await service.submit(user, 'loan-1');
    const [txArg, event] =
      notifications.enqueueWorkflowEventInTransaction.mock.calls[0];
    expect(txArg).toBe(tx);
    expect(event).toMatchObject({
      eventKey: 'LOAN_APPROVAL_REQUESTED',
      transitionId: `submitted:${new Date('2026-07-02T10:00:00Z').getTime()}`,
    });
    expect(notifications.emit).toHaveBeenCalledWith(
      expect.objectContaining({ workflowEnqueued: true }),
    );
  });

  it('a failure after the domain write but before commit leaves no announcement', async () => {
    const { service, tx, notifications } = setup({
      enqueued: true,
      commitFails: true,
    });
    await expect(service.submit(user, 'loan-1')).rejects.toThrow(
      'commit failed',
    );
    expect(tx.loanRequest.update).toHaveBeenCalled();
    expect(notifications.emit).not.toHaveBeenCalled();
  });

  it('outside durable mode the post-commit dispatch is unchanged', async () => {
    const { service, notifications } = setup({ enqueued: false });
    await service.submit(user, 'loan-1');
    expect(notifications.emit).toHaveBeenCalledWith(
      expect.objectContaining({ workflowEnqueued: false }),
    );
  });
});

function createService(
  prisma: object,
  overrides: {
    approvalResolver?: object;
    approvals?: object;
    notifications?: object;
  } = {},
) {
  return new LoansService(
    prisma as PrismaService,
    { log: jest.fn() } as never,
    (overrides.approvals ?? {}) as never,
    (overrides.approvalResolver ?? {}) as never,
    (overrides.notifications ?? {}) as never,
  );
}
