/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-return -- mocked storage in a spec */

import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { provisionedUser } from '../../common/testing/provisioned-role-user';
import { ProjectLifecycleService } from './project-lifecycle.service';
import { ProjectTemplatesService } from './project-templates.service';

/*
 * ITEM-0254 (ADR-0034): the scope check is repeated against the row LOCKED inside
 * the transaction, because the project manager may change between the early check
 * and the lock. The early read here says "emp-1 manages it"; the locked row says
 * otherwise.
 */
const TENANT = 'tenant-a';
const SCOPED = {
  userId: 'user-manager',
  tenantId: TENANT,
  ...provisionedUser(ROLE_KEYS.MANAGER),
} as unknown as AuthenticatedUser;
const TENANT_WIDE = {
  userId: 'user-admin',
  tenantId: TENANT,
  ...provisionedUser(ROLE_KEYS.SYSTEM_ADMIN),
} as unknown as AuthenticatedUser;

const PASSED = 'passed-the-locked-check';

async function outcome(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return error;
  }
  return undefined;
}

function txFor(lockedManager: string | null, me: string | null) {
  return {
    $executeRaw: jest.fn(async () => 1),
    $queryRaw: jest.fn(async () => [
      { status: 'ACTIVE', projectManagerEmployeeId: lockedManager },
    ]),
    employee: {
      findFirst: jest.fn(async () => (me ? { id: me } : null)),
    },
    // Anything read after the locked check ends the run with a sentinel.
    projectClosure: {
      findFirst: jest.fn(async () => {
        throw new Error(PASSED);
      }),
    },
    workItem: {
      count: jest.fn(async () => {
        throw new Error(PASSED);
      }),
    },
  };
}

function prismaFor(tx: ReturnType<typeof txFor>, earlyMe: string | null) {
  return {
    employee: {
      findFirst: jest.fn(async () => (earlyMe ? { id: earlyMe } : null)),
    },
    projectTemplate: {
      findFirst: jest.fn(async () => ({
        id: 'tpl-1',
        key: 'launch',
        name: 'Launch',
        isActive: true,
        definition: { phases: [{ name: 'Plan', tasks: [{ title: 'Scope' }] }] },
      })),
    },
    $transaction: jest.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
  };
}

function lifecycle(tx: ReturnType<typeof txFor>) {
  const prisma = prismaFor(tx, 'emp-1');
  const projects = {
    // The EARLY read: emp-1 still manages the project.
    findByIdForUser: jest.fn(async () => ({
      id: 'project-1',
      projectManagerEmployeeId: 'emp-1',
    })),
  };
  const service = new ProjectLifecycleService(
    prisma as never,
    { log: jest.fn() } as never,
    projects as never,
    {} as never,
    { assertEntitled: jest.fn(async () => undefined) } as never,
  );
  return { service, prisma };
}

describe.each(['start', 'close', 'reopen'] as const)(
  'closure %s revalidates scope against the locked project row',
  (method) => {
    const call = (service: ProjectLifecycleService, user: AuthenticatedUser) =>
      (
        service[method] as (
          u: AuthenticatedUser,
          p: string,
          d: Record<string, unknown>,
        ) => Promise<unknown>
      )(user, 'project-1', { cancelOpenItems: true });

    it('refuses a scoped holder when the manager changed after the early check', async () => {
      const tx = txFor('emp-2', 'emp-1');
      const { service, prisma } = lifecycle(tx);
      const error = await outcome(() => call(service, SCOPED));
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(error).toMatchObject({
        errorCode: 'PROJECT_LIFECYCLE_OUT_OF_SCOPE',
        statusCode: 403,
      });
      expect(tx.projectClosure.findFirst).not.toHaveBeenCalled();
    });

    it('refuses a scoped holder when the locked row has no manager any more', async () => {
      const tx = txFor(null, 'emp-1');
      const { service } = lifecycle(tx);
      expect(await outcome(() => call(service, SCOPED))).toMatchObject({
        errorCode: 'PROJECT_LIFECYCLE_OUT_OF_SCOPE',
      });
    });

    it('lets a scoped holder who still manages the locked row past the check', async () => {
      const tx = txFor('emp-1', 'emp-1');
      const { service } = lifecycle(tx);
      const error = await outcome(() => call(service, SCOPED));
      expect((error as Error).message).toBe(PASSED);
      expect(tx.employee.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenantId: TENANT,
            userId: 'user-manager',
          }),
        }),
      );
    });

    it('lets a tenant-wide holder through whoever manages it, with no lookup', async () => {
      const tx = txFor('emp-2', null);
      const { service } = lifecycle(tx);
      const error = await outcome(() => call(service, TENANT_WIDE));
      expect((error as Error).message).toBe(PASSED);
      expect(tx.employee.findFirst).not.toHaveBeenCalled();
    });
  },
);

describe('apply-template revalidates scope against the locked project row', () => {
  function templates(tx: ReturnType<typeof txFor>) {
    const prisma = prismaFor(tx, 'emp-1');
    const projects = {
      findByIdForUser: jest.fn(async () => ({
        id: 'project-1',
        projectManagerEmployeeId: 'emp-1',
      })),
    };
    const service = new ProjectTemplatesService(
      prisma as never,
      { log: jest.fn() } as never,
      projects as never,
      { assertInWriteScope: jest.fn() } as never,
      { assertEntitled: jest.fn(async () => undefined) } as never,
    );
    return service;
  }
  const dto = { templateId: 'tpl-1', runKey: 'run-1' };

  it('refuses a scoped holder when the manager changed after the early check', async () => {
    const tx = txFor('emp-2', 'emp-1');
    const error = await outcome(() =>
      templates(tx).apply(SCOPED, 'project-1', dto),
    );
    expect(error).toMatchObject({
      errorCode: 'PROJECT_LIFECYCLE_OUT_OF_SCOPE',
      statusCode: 403,
    });
    expect(tx.workItem.count).not.toHaveBeenCalled();
  });

  it('lets a scoped holder who still manages it past the check', async () => {
    const tx = txFor('emp-1', 'emp-1');
    const error = await outcome(() =>
      templates(tx).apply(SCOPED, 'project-1', dto),
    );
    expect((error as Error).message).toBe(PASSED);
  });

  it('lets a tenant-wide holder through', async () => {
    const tx = txFor('emp-2', null);
    const error = await outcome(() =>
      templates(tx).apply(TENANT_WIDE, 'project-1', dto),
    );
    expect((error as Error).message).toBe(PASSED);
    expect(tx.employee.findFirst).not.toHaveBeenCalled();
  });
});
