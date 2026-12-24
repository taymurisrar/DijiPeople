import { AUDIT_ACTIONS } from '../../common/constants/audit-actions';
import { LeavePolicyResolverService } from './leave-policy-resolver.service';
import { LeaveService } from './leave.service';

/**
 * BUG-2044 — the leave module audited the decision and not the request.
 *
 * The log could show `LEAVE_REQUEST_APPROVED` with no record of the request
 * ever having been made, and none of the configuration that governs leave —
 * types, policies, policy rules, policy assignments — wrote a row at all.
 */

const currentUser = {
  tenantId: 'tenant-1',
  userId: 'user-1',
  roleIds: ['role-1'],
  roleKeys: ['system-admin'],
  permissionKeys: ['leave.manage'],
} as never;

function createService(notifications: object = { dispatch: jest.fn() }) {
  const auditService = { log: jest.fn() };
  const leaveRepository = {
    createLeaveType: jest.fn().mockResolvedValue({
      id: 'leave-type-1',
      name: 'Annual Leave',
      consumesBalance: true,
    }),
    updateLeaveType: jest.fn().mockResolvedValue({ count: 1 }),
    findLeaveTypeById: jest.fn().mockResolvedValue({
      id: 'leave-type-1',
      name: 'Annual Leave',
      code: 'ANNUAL',
      category: 'ANNUAL',
      isPaid: true,
      affectsPayroll: false,
      consumesBalance: true,
      employeeRequestAllowed: true,
      requiresAttachment: false,
      allowHalfDay: true,
      allowHourlyLeave: false,
      requiresApproval: true,
      isActive: true,
    }),
    createLeavePolicy: jest.fn().mockResolvedValue({
      id: 'leave-policy-1',
      name: 'Default',
    }),
    updateLeavePolicy: jest.fn().mockResolvedValue({ count: 1 }),
    findLeavePolicyById: jest.fn().mockResolvedValue({
      id: 'leave-policy-1',
      name: 'Default',
      isActive: true,
    }),
    findLeavePolicyRuleByPolicyAndLeaveType: jest.fn().mockResolvedValue(null),
    createLeavePolicyRule: jest.fn().mockResolvedValue({
      id: 'leave-policy-rule-1',
      leaveTypeId: 'leave-type-1',
    }),
    createLeavePolicyAssignment: jest.fn().mockResolvedValue({
      id: 'leave-policy-assignment-1',
      leavePolicyId: 'leave-policy-1',
    }),
    findActiveLeavePolicyAssignments: jest.fn().mockResolvedValue([]),
    listActiveLeavePolicyRules: jest.fn().mockResolvedValue([]),
    findOverlappingLeaveRequests: jest.fn().mockResolvedValue([]),
  };

  const service = new LeaveService(
    { $transaction: jest.fn() } as never,
    leaveRepository as never,
    { findByUserIdAndTenant: jest.fn() } as never,
    {} as never,
    auditService as never,
    { resolveApprovalRoute: jest.fn().mockResolvedValue([]) } as never,
    notifications as never,
    new LeavePolicyResolverService(
      { businessUnit: { findFirst: jest.fn() } } as never,
      leaveRepository as never,
    ) as never,
    { reconcileTenant: jest.fn().mockResolvedValue(undefined) } as never,
  );

  return { service, auditService, leaveRepository };
}

describe('leave configuration auditing', () => {
  it('writes an audit row when a leave type is created', async () => {
    const { service, auditService } = createService();

    await service.createLeaveType(currentUser, {
      name: 'Annual Leave',
      category: 'ANNUAL',
    } as never);

    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        actorUserId: 'user-1',
        action: AUDIT_ACTIONS.LEAVE_TYPE_CREATED,
        entityType: 'LeaveType',
        entityId: 'leave-type-1',
      }),
    );
  });

  it('writes both snapshots when a leave type changes', async () => {
    /*
     * The QA run changed `consumesBalance` and nothing recorded it. That flag
     * decides whether leave draws down a balance the tenant owes, so before and
     * after are the point of the row.
     */
    const { service, auditService } = createService();

    await service.updateLeaveType(currentUser, 'leave-type-1', {
      consumesBalance: false,
    } as never);

    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AUDIT_ACTIONS.LEAVE_TYPE_UPDATED,
        entityType: 'LeaveType',
        entityId: 'leave-type-1',
        beforeSnapshot: expect.objectContaining({
          consumesBalance: true,
        }) as Record<string, unknown>,
        afterSnapshot: expect.anything() as unknown,
      }),
    );
  });

  it('audits deactivating a leave type through the update it performs', async () => {
    /*
     * `deactivateLeaveType` delegates to `updateLeaveType`, so it needs no call
     * site of its own — and must not produce a second row.
     */
    const { service, auditService, leaveRepository } = createService();
    const prisma = (service as unknown as { prisma: Record<string, unknown> })
      .prisma;
    const zero = { count: jest.fn().mockResolvedValue(0) };
    Object.assign(prisma, {
      leavePolicyRule: zero,
      leaveRequest: zero,
      leaveBalance: zero,
      leaveConsumptionRecord: zero,
    });
    leaveRepository.updateLeaveType.mockResolvedValue({ count: 1 });

    await service.deactivateLeaveType(currentUser, 'leave-type-1');

    expect(auditService.log).toHaveBeenCalledTimes(1);
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: AUDIT_ACTIONS.LEAVE_TYPE_UPDATED }),
    );
  });

  it('writes an audit row when a leave policy is created', async () => {
    const { service, auditService } = createService();

    await service.createLeavePolicy(currentUser, { name: 'Default' } as never);

    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AUDIT_ACTIONS.LEAVE_POLICY_CREATED,
        entityType: 'LeavePolicy',
        entityId: 'leave-policy-1',
      }),
    );
  });

  it('writes an audit row when a leave policy changes', async () => {
    const { service, auditService } = createService();

    await service.updateLeavePolicy(currentUser, 'leave-policy-1', {
      name: 'Standard',
    } as never);

    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AUDIT_ACTIONS.LEAVE_POLICY_UPDATED,
        entityId: 'leave-policy-1',
        beforeSnapshot: expect.objectContaining({ name: 'Default' }) as Record<
          string,
          unknown
        >,
      }),
    );
  });

  it('writes an audit row when a policy rule is created', async () => {
    const { service, auditService } = createService();

    await service.createLeavePolicyRule(currentUser, 'leave-policy-1', {
      leaveTypeId: 'leave-type-1',
      entitlementDays: 20,
      accrualType: 'ANNUAL_GRANT',
    } as never);

    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AUDIT_ACTIONS.LEAVE_POLICY_RULE_CREATED,
        entityType: 'LeavePolicyRule',
        entityId: 'leave-policy-rule-1',
      }),
    );
  });

  it('does not audit a policy rule the service refused to create', async () => {
    const { service, auditService, leaveRepository } = createService();
    leaveRepository.findLeavePolicyRuleByPolicyAndLeaveType.mockResolvedValue({
      id: 'existing-rule',
    });

    await expect(
      service.createLeavePolicyRule(currentUser, 'leave-policy-1', {
        leaveTypeId: 'leave-type-1',
        accrualType: 'ANNUAL_GRANT',
      } as never),
    ).rejects.toThrow();

    expect(auditService.log).not.toHaveBeenCalled();
  });

  it('audits against the tenant of the acting user', async () => {
    const { service, auditService } = createService();

    await service.createLeavePolicy(currentUser, {
      name: 'Default',
      tenantId: 'tenant-2',
    } as never);

    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-1' }),
    );
  });
});

function leaveRequestRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'leave-request-1',
    tenantId: 'tenant-1',
    employeeId: 'employee-1',
    leaveTypeId: 'leave-type-1',
    startDate: new Date('2026-04-10'),
    endDate: new Date('2026-04-11'),
    totalDays: 2,
    reason: 'Family',
    status: 'PENDING',
    attachmentRequired: false,
    attachmentReference: null,
    documentLinks: [],
    createdAt: new Date('2026-04-01'),
    updatedAt: new Date('2026-04-01'),
    employee: {
      id: 'employee-1',
      employeeCode: 'EMP-0002',
      firstName: 'Ada',
      lastName: 'Lovelace',
      preferredName: null,
    },
    leaveType: { id: 'leave-type-1', name: 'Annual Leave' },
    approvalSteps: [],
    ...overrides,
  };
}

describe('leave request auditing', () => {
  it('writes an audit row when a leave request is submitted', async () => {
    /*
     * Only the decision was audited, so the trail could show a request being
     * approved with no record of it ever having been asked for.
     */
    const { service, auditService, leaveRepository } = createService();
    const prisma = (service as unknown as { prisma: Record<string, unknown> })
      .prisma;
    (prisma.$transaction as jest.Mock).mockImplementation(
      async (callback: (tx: unknown) => Promise<unknown>) =>
        // `$executeRaw` is the per-employee advisory lock taken before the
        // overlap re-check (DP-QA-020).
        callback({ $executeRaw: jest.fn().mockResolvedValue(1) }),
    );
    Object.assign(leaveRepository, {
      createLeaveRequest: jest.fn().mockResolvedValue(leaveRequestRow()),
    });
    /*
     * A leave type that does not draw down a balance keeps this test on the
     * audit call rather than on the entitlement model, which REG-306 covers.
     */
    leaveRepository.findLeaveTypeById.mockResolvedValue({
      id: 'leave-type-1',
      name: 'Annual Leave',
      isActive: true,
      employeeRequestAllowed: true,
      consumesBalance: false,
      requiresAttachment: false,
    });
    Object.assign(prisma, {
      leaveRequest: { findFirst: jest.fn().mockResolvedValue(null) },
      leaveBalance: {
        findUnique: jest.fn().mockResolvedValue({ totalRemaining: 20 }),
      },
      approvalRequest: {
        upsert: jest.fn().mockResolvedValue({ id: 'approval-request-1' }),
      },
      approvalStep: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      approvalAction: {
        create: jest.fn().mockResolvedValue({ id: 'approval-action-1' }),
      },
    });
    const employeesRepository = (
      service as unknown as {
        employeesRepository: { findByUserIdAndTenant: jest.Mock };
      }
    ).employeesRepository;
    employeesRepository.findByUserIdAndTenant.mockResolvedValue({
      id: 'employee-1',
      managerEmployeeId: null,
      manager: null,
      departmentId: null,
      businessUnitId: null,
      employeeLevelId: null,
    });

    await service.submitLeaveRequest(currentUser, {
      leaveTypeId: '6f314f65-cd24-42f2-88ea-5f712fa96f55',
      startDate: '2026-04-10',
      endDate: '2026-04-11',
    } as never);

    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        actorUserId: 'user-1',
        action: AUDIT_ACTIONS.LEAVE_REQUEST_SUBMITTED,
        entityType: 'LeaveRequest',
        entityId: 'leave-request-1',
      }),
    );
  });
});

describe('leave submit transactional workflow enqueue (WP-03.S6)', () => {
  function submitFixture(opts: { enqueued: boolean; commitFails?: boolean }) {
    const notifications = {
      emit: jest.fn().mockResolvedValue({}),
      enqueueWorkflowEventInTransaction: jest
        .fn()
        .mockResolvedValue(opts.enqueued),
    };
    const { service, leaveRepository } = createService(notifications);
    const prisma = (service as unknown as { prisma: Record<string, unknown> })
      .prisma;
    const tx = { $executeRaw: jest.fn().mockResolvedValue(1) };
    (prisma.$transaction as jest.Mock).mockImplementation(
      async (callback: (t: unknown) => Promise<unknown>) => {
        const result = await callback(tx);
        if (opts.commitFails) throw new Error('commit failed');
        return result;
      },
    );
    const row = leaveRequestRow({
      approvalSteps: [
        {
          id: 'step-1',
          stepOrder: 1,
          approverType: 'USER',
          approverUserId: 'approver-1',
          approverRoleId: null,
          approvalMode: 'ANY_ONE',
          approvalGroupKey: null,
          resolvedApproverType: null,
          status: 'PENDING',
          actedAt: null,
          comments: null,
          createdAt: new Date('2026-04-01'),
          approverUser: null,
        },
      ],
    });
    Object.assign(leaveRepository, {
      createLeaveRequest: jest.fn().mockResolvedValue(row),
    });
    leaveRepository.findLeaveTypeById.mockResolvedValue({
      id: 'leave-type-1',
      name: 'Annual Leave',
      isActive: true,
      employeeRequestAllowed: true,
      consumesBalance: false,
      requiresAttachment: false,
    });
    Object.assign(prisma, {
      leaveRequest: { findFirst: jest.fn().mockResolvedValue(null) },
      leaveBalance: {
        findUnique: jest.fn().mockResolvedValue({ totalRemaining: 20 }),
      },
      approvalRequest: {
        upsert: jest.fn().mockResolvedValue({ id: 'approval-request-1' }),
        update: jest.fn().mockResolvedValue({}),
      },
      approvalStep: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
        upsert: jest.fn().mockResolvedValue({ id: 'generic-step-1' }),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      approvalAssignment: {
        upsert: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      approvalAction: {
        create: jest.fn().mockResolvedValue({ id: 'approval-action-1' }),
      },
    });
    (
      service as unknown as {
        employeesRepository: { findByUserIdAndTenant: jest.Mock };
      }
    ).employeesRepository.findByUserIdAndTenant.mockResolvedValue({
      id: 'employee-1',
      managerEmployeeId: null,
      manager: null,
      departmentId: null,
      businessUnitId: null,
      employeeLevelId: null,
    });
    return { service, tx, notifications, leaveRepository };
  }

  const dto = {
    leaveTypeId: '6f314f65-cd24-42f2-88ea-5f712fa96f55',
    startDate: '2026-04-10',
    endDate: '2026-04-11',
  } as never;

  it('writes the workflow event through the transaction client, then announces without re-dispatching', async () => {
    const { service, tx, notifications } = submitFixture({ enqueued: true });
    await service.submitLeaveRequest(currentUser, dto);
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    const [txArg, event] =
      notifications.enqueueWorkflowEventInTransaction.mock.calls[0];
    expect(txArg).toBe(tx);
    expect(event).toMatchObject({
      eventKey: 'leave.request.submitted.approver',
      relatedEntityId: 'leave-request-1',
    });
    expect(notifications.emit).toHaveBeenCalledWith(
      expect.objectContaining({ workflowEnqueued: true }),
    );
  });

  it('a failure after the domain write but before commit leaves no announcement', async () => {
    const { service, notifications, leaveRepository } = submitFixture({
      enqueued: true,
      commitFails: true,
    });
    await expect(service.submitLeaveRequest(currentUser, dto)).rejects.toThrow(
      'commit failed',
    );
    expect(leaveRepository.createLeaveRequest).toHaveBeenCalled();
    expect(notifications.emit).not.toHaveBeenCalled();
  });

  it('outside durable mode the post-commit dispatch is unchanged', async () => {
    const { service, notifications } = submitFixture({ enqueued: false });
    await service.submitLeaveRequest(currentUser, dto);
    expect(notifications.emit).toHaveBeenCalledWith(
      expect.objectContaining({ workflowEnqueued: false }),
    );
  });
});
