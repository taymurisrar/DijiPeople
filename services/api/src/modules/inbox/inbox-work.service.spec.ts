import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { InboxWorkService } from './inbox-work.service';

function userWith(
  permissionKeys: string[],
  roleKeys = ['employee'],
): AuthenticatedUser {
  return {
    userId: 'user-1',
    tenantId: 'tenant-1',
    email: 'u@example.com',
    roleIds: [],
    roleKeys,
    permissionKeys,
  } as AuthenticatedUser;
}

function build(options: {
  approvals?: jest.Mock;
  offered?: (feature: string) => boolean;
  tasks?: Array<{ id: string; title: string; createdAt: Date }>;
  notifications?: Array<{ relatedEntityId: string }>;
  updateStatus?: jest.Mock;
}) {
  const taskFindMany = jest.fn().mockResolvedValue(
    (options.tasks ?? []).map((task) => ({
      ...task,
      checklistGroup: null,
      employeeOnboardingId: 'onb-1',
    })),
  );
  const prisma = {
    onboardingTask: {
      count: jest.fn().mockResolvedValue(options.tasks?.length ?? 0),
      findMany: taskFindMany,
    },
    notification: {
      findMany: jest.fn().mockResolvedValue(options.notifications ?? []),
    },
    employee: { findFirst: jest.fn().mockResolvedValue(null) },
    workItem: { count: jest.fn(), findMany: jest.fn() },
  };
  const approvals = {
    listPendingForUser:
      options.approvals ?? jest.fn().mockResolvedValue({ total: 0, items: [] }),
  };
  const entitlements = {
    isOffered: jest.fn(async (_tenant: string, keys: string[]) =>
      (options.offered ?? (() => true))(keys[0]),
    ),
  };
  const inbox = { updateStatus: options.updateStatus ?? jest.fn() };
  const service = new InboxWorkService(
    prisma as never,
    inbox as never,
    approvals as never,
    entitlements as never,
  );
  return { service, prisma, approvals, entitlements, inbox };
}

describe('InboxWorkService.listWork', () => {
  it('merges approvals and tasks newest first and reports unread from notifications', async () => {
    const { service } = build({
      approvals: jest.fn().mockResolvedValue({
        total: 1,
        items: [
          {
            assignmentId: 'a1',
            approvalId: 'ap-1',
            title: 'Leave: Sam',
            requestNumber: 'APR-1',
            moduleKey: 'leave',
            entityId: 'leave-9',
            assignedAtUtc: new Date('2026-12-02T00:00:00Z'),
          },
        ],
      }),
      tasks: [
        {
          id: 't1',
          title: 'Collect laptop',
          createdAt: new Date('2026-12-03T00:00:00Z'),
        },
      ],
      notifications: [{ relatedEntityId: 'leave-9' }],
    });

    const result = await service.listWork(
      userWith(['onboarding.read', 'inbox.read']),
      {},
    );

    expect(result.items.map((item) => item.key)).toEqual([
      'task:t1',
      'approval:ap-1',
    ]);
    expect(result.items.find((item) => item.kind === 'approval')?.unread).toBe(
      true,
    );
    expect(result.items.find((item) => item.kind === 'task')?.unread).toBe(
      false,
    );
    expect(result.unreadCount).toBe(1);
    expect(result.total).toBe(2);
  });

  it('omits onboarding tasks when the plan does not offer onboarding', async () => {
    const { service, prisma } = build({
      offered: (feature) => feature !== 'onboarding',
      tasks: [{ id: 't1', title: 'x', createdAt: new Date() }],
    });
    const result = await service.listWork(userWith(['onboarding.read']), {});
    expect(result.items).toHaveLength(0);
    expect(prisma.onboardingTask.findMany).not.toHaveBeenCalled();
  });

  it('omits onboarding tasks when the caller lacks onboarding.read', async () => {
    const { service, prisma } = build({
      tasks: [{ id: 't1', title: 'x', createdAt: new Date() }],
    });
    const result = await service.listWork(userWith([]), {});
    expect(result.items).toHaveLength(0);
    expect(prisma.onboardingTask.findMany).not.toHaveBeenCalled();
  });

  it('treats a caller without approvals read as having no approvals source', async () => {
    const { service } = build({
      approvals: jest.fn().mockRejectedValue(new ForbiddenException()),
    });
    const result = await service.listWork(userWith([]), { kind: 'approval' });
    expect(result.items).toEqual([]);
    expect(result.total).toBe(0);
  });

  it('scopes task and notification reads to the caller and tenant', async () => {
    const { service, prisma } = build({
      tasks: [{ id: 't1', title: 'x', createdAt: new Date() }],
    });
    await service.listWork(userWith(['onboarding.read']), {});
    expect(prisma.onboardingTask.findMany.mock.calls[0][0].where).toMatchObject(
      {
        tenantId: 'tenant-1',
        assignedUserId: 'user-1',
      },
    );
    expect(prisma.notification.findMany.mock.calls[0][0].where).toMatchObject({
      tenantId: 'tenant-1',
      recipientUserId: 'user-1',
    });
  });

  it('pages a single source exactly with skip and take', async () => {
    const { service, prisma } = build({
      tasks: [{ id: 't1', title: 'x', createdAt: new Date() }],
    });
    await service.listWork(userWith(['onboarding.read']), {
      kind: 'task',
      page: 3,
      pageSize: 10,
    });
    expect(prisma.onboardingTask.findMany.mock.calls[0][0]).toMatchObject({
      take: 10,
      skip: 20,
    });
  });

  it('filters to unread items on request', async () => {
    const { service } = build({
      tasks: [
        { id: 't1', title: 'a', createdAt: new Date('2026-12-02') },
        { id: 't2', title: 'b', createdAt: new Date('2026-12-03') },
      ],
      notifications: [{ relatedEntityId: 't1' }],
    });
    const result = await service.listWork(userWith(['onboarding.read']), {
      unread: true,
    });
    expect(result.items.map((item) => item.key)).toEqual(['task:t1']);
  });
});

describe('InboxWorkService.bulkUpdate', () => {
  it('refuses the whole call when the caller lacks the privilege for that status', async () => {
    const { service, inbox } = build({});
    await expect(
      service.bulkUpdate(userWith(['inbox.markRead']), {
        ids: ['n1'],
        status: 'ARCHIVED',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(inbox.updateStatus).not.toHaveBeenCalled();
  });

  it("answers NOT_FOUND per row for ids that are not the caller's, without failing the call", async () => {
    const updateStatus = jest.fn(async (_user: unknown, id: string) => {
      if (id === 'foreign')
        throw new NotFoundException('Notification was not found.');
      return { status: 'READ' };
    });
    const { service } = build({ updateStatus });
    const result = await service.bulkUpdate(userWith(['inbox.markRead']), {
      ids: ['mine', 'foreign', 'mine'],
      status: 'READ',
    });
    expect(result.updated).toBe(1);
    expect(result.results).toEqual([
      { id: 'mine', ok: true },
      { id: 'foreign', ok: false, reason: 'NOT_FOUND' },
    ]);
  });

  it('does not swallow unexpected errors', async () => {
    const { service } = build({
      updateStatus: jest.fn().mockRejectedValue(new Error('db down')),
    });
    await expect(
      service.bulkUpdate(userWith(['inbox.markRead']), {
        ids: ['a'],
        status: 'READ',
      }),
    ).rejects.toThrow('db down');
  });

  it('lets an elevated tenant role through, matching the guard', async () => {
    const updateStatus = jest.fn().mockResolvedValue({ status: 'ARCHIVED' });
    const { service } = build({ updateStatus });
    const result = await service.bulkUpdate(
      userWith([], [ROLE_KEYS.SYSTEM_ADMIN]),
      { ids: ['a'], status: 'ARCHIVED' },
    );
    expect(result.updated).toBe(1);
  });
});
