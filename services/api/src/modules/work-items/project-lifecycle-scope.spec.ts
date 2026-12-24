/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call -- mocked storage in a spec */
import { Reflector } from '@nestjs/core';
import { NotFoundException } from '@nestjs/common';
import { SecurityAccessLevel } from '@prisma/client';
import {
  PERMISSION_KEYS,
  FOUNDATION_PERMISSION_DEFINITIONS,
} from '../../common/constants/permissions';
import {
  ENTITY_KEYS,
  RBAC_ENTITIES,
  ROLE_KEYS,
  legacyPermissionToMatrixPrivileges,
  matrixPrivilegeToPermissionKey,
} from '../../common/constants/rbac-matrix';
import { REQUIRED_ENTITLEMENTS_KEY } from '../../common/decorators/require-entitlement.decorator';
import {
  REQUIRED_PERMISSIONS_KEY,
  REQUIRED_RBAC_PERMISSIONS_KEY,
  type RequiredRbacPermission,
} from '../../common/decorators/require-permissions.decorator';
import { TENANT_FEATURE_KEYS } from '../../common/constants/tenant-features';
import { AppError } from '../../common/errors/app-error';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { satisfiesPermissionRequirement } from '../../common/security/permission-evaluation';
import { provisionedUser } from '../../common/testing/provisioned-role-user';
import { WorkLaborCostController } from '../work-intelligence/work-labor-cost.controller';
import { LaborRatesController } from '../work-intelligence/labor-rates.controller';
import { WorkLaborCostService } from '../work-intelligence/work-labor-cost.service';
import {
  assertCanEditTemplate,
  assertCanManageProject,
  holdsTenantWideLifecycle,
} from './project-lifecycle-scope';
import { ProjectLifecycleController } from './project-lifecycle.controller';
import { ProjectLifecycleService } from './project-lifecycle.service';
import { ProjectTemplatesController } from './project-templates.controller';
import { ProjectTemplatesService } from './project-templates.service';

/*
 * ITEM-0254 (ADR-0034) and ITEM-0251 (ADR-0033). The scope of project-lifecycle.create/update
 * is decided in the service, not the guard, so these exercise the services with the
 * real decision functions and mocked storage.
 */
const TENANT = 'tenant-a';
const OTHER_TENANT = 'tenant-b';

function userOf(
  role: Parameters<typeof provisionedUser>[0],
  userId: string,
  tenantId = TENANT,
): AuthenticatedUser {
  return {
    userId,
    tenantId,
    ...provisionedUser(role),
  } as unknown as AuthenticatedUser;
}

/** A custom role: not elevated, holding exactly the given matrix rows. */
function customUser(
  userId: string,
  keys: string[],
  rows: Array<[string, string, SecurityAccessLevel]>,
): AuthenticatedUser {
  return {
    userId,
    tenantId: TENANT,
    roleKeys: ['custom-role'],
    permissionKeys: keys,
    rolePrivileges: rows.map(([entityKey, privilege, accessLevel]) => ({
      entityKey,
      privilege,
      accessLevel,
      roleId: 'custom-role',
    })),
  } as unknown as AuthenticatedUser;
}

const MANAGER = userOf(ROLE_KEYS.MANAGER, 'user-manager');
const ADMIN = userOf(ROLE_KEYS.SYSTEM_ADMIN, 'user-admin');
const TENANT_WIDE_CUSTOM = customUser(
  'user-custom',
  ['project-lifecycle.create', 'project-lifecycle.update'],
  [
    [ENTITY_KEYS.PROJECT_LIFECYCLE, 'CREATE', SecurityAccessLevel.TENANT],
    [ENTITY_KEYS.PROJECT_LIFECYCLE, 'WRITE', SecurityAccessLevel.TENANT],
  ],
);

function prismaWithEmployee(employeeId: string | null) {
  return {
    employee: {
      findFirst: jest.fn(async () => (employeeId ? { id: employeeId } : null)),
    },
  };
}

async function refusal(promise: Promise<unknown> | (() => void)) {
  try {
    if (typeof promise === 'function') promise();
    else await promise;
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('who holds project-lifecycle tenant-wide', () => {
  it('administrators and a tenant-level custom grant do; the manager does not', () => {
    expect(holdsTenantWideLifecycle(ADMIN)).toBe(true);
    expect(holdsTenantWideLifecycle(userOf(ROLE_KEYS.GLOBAL_ADMIN, 'g'))).toBe(
      true,
    );
    expect(holdsTenantWideLifecycle(TENANT_WIDE_CUSTOM)).toBe(true);
    expect(holdsTenantWideLifecycle(MANAGER)).toBe(false);
    expect(holdsTenantWideLifecycle(userOf(ROLE_KEYS.HR, 'hr'))).toBe(false);
    expect(holdsTenantWideLifecycle(userOf(ROLE_KEYS.EMPLOYEE, 'e'))).toBe(
      false,
    );
  });
});

describe('tenant-wide is decided per action', () => {
  const createOnlyTenant = customUser(
    'u-c',
    ['project-lifecycle.create'],
    [[ENTITY_KEYS.PROJECT_LIFECYCLE, 'CREATE', SecurityAccessLevel.TENANT]],
  );
  const updateOnlyTenant = customUser(
    'u-u',
    ['project-lifecycle.update'],
    [[ENTITY_KEYS.PROJECT_LIFECYCLE, 'WRITE', SecurityAccessLevel.TENANT]],
  );

  it('CREATE at TENANT is tenant-wide for creating, and does not widen apply/close/edit', async () => {
    expect(holdsTenantWideLifecycle(createOnlyTenant, 'CREATE' as never)).toBe(
      true,
    );
    expect(holdsTenantWideLifecycle(createOnlyTenant)).toBe(false);
    const prisma = prismaWithEmployee('someone-else');
    expect(
      await refusal(
        assertCanManageProject(prisma as never, createOnlyTenant, {
          projectManagerEmployeeId: 'emp-1',
        }),
      ),
    ).toBeInstanceOf(AppError);
    expect(() =>
      assertCanEditTemplate(createOnlyTenant, { createdById: 'x' }),
    ).toThrow();
  });

  it('WRITE at TENANT is tenant-wide for apply/close/edit, and does not make creating tenant-wide', async () => {
    expect(holdsTenantWideLifecycle(updateOnlyTenant)).toBe(true);
    expect(holdsTenantWideLifecycle(updateOnlyTenant, 'CREATE' as never)).toBe(
      false,
    );
    await expect(
      assertCanManageProject(
        prismaWithEmployee(null) as never,
        updateOnlyTenant,
        {
          projectManagerEmployeeId: 'emp-1',
        },
      ),
    ).resolves.toBeUndefined();
  });
});

describe('assertCanManageProject', () => {
  it('lets a tenant-wide holder act on any project without a lookup', async () => {
    const prisma = prismaWithEmployee(null);
    await expect(
      assertCanManageProject(prisma as never, ADMIN, {
        projectManagerEmployeeId: 'someone-else',
      }),
    ).resolves.toBeUndefined();
    expect(prisma.employee.findFirst).not.toHaveBeenCalled();
  });

  it('lets a scoped manager act on the project they manage', async () => {
    const prisma = prismaWithEmployee('emp-1');
    await expect(
      assertCanManageProject(prisma as never, MANAGER, {
        projectManagerEmployeeId: 'emp-1',
      }),
    ).resolves.toBeUndefined();
    // The employee is found by the caller's own user id inside their own tenant.
    expect(prisma.employee.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: TENANT,
          userId: 'user-manager',
        }),
      }),
    );
  });

  it('refuses a manager of another project with PROJECT_LIFECYCLE_OUT_OF_SCOPE (403)', async () => {
    const prisma = prismaWithEmployee('emp-1');
    const error = await refusal(
      assertCanManageProject(prisma as never, MANAGER, {
        projectManagerEmployeeId: 'emp-2',
      }),
    );
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({
      errorCode: 'PROJECT_LIFECYCLE_OUT_OF_SCOPE',
      statusCode: 403,
    });
  });

  it('refuses a project with no manager, and a caller with no employee record', async () => {
    expect(
      await refusal(
        assertCanManageProject(prismaWithEmployee('emp-1') as never, MANAGER, {
          projectManagerEmployeeId: null,
        }),
      ),
    ).toMatchObject({ errorCode: 'PROJECT_LIFECYCLE_OUT_OF_SCOPE' });
    expect(
      await refusal(
        assertCanManageProject(prismaWithEmployee(null) as never, MANAGER, {
          projectManagerEmployeeId: 'emp-1',
        }),
      ),
    ).toMatchObject({ errorCode: 'PROJECT_LIFECYCLE_OUT_OF_SCOPE' });
  });

  it('does not treat the account, delivery or approval manager as the project manager', async () => {
    const error = await refusal(
      assertCanManageProject(prismaWithEmployee('emp-1') as never, MANAGER, {
        projectManagerEmployeeId: 'emp-9',
        accountManagerEmployeeId: 'emp-1',
        deliveryManagerEmployeeId: 'emp-1',
        approvalManagerEmployeeId: 'emp-1',
      } as never),
    );
    expect(error).toMatchObject({
      errorCode: 'PROJECT_LIFECYCLE_OUT_OF_SCOPE',
    });
  });
});

describe('assertCanEditTemplate', () => {
  it('lets a tenant-wide holder edit any template, seeded ones included', () => {
    expect(() =>
      assertCanEditTemplate(ADMIN, { createdById: 'x' }),
    ).not.toThrow();
    expect(() =>
      assertCanEditTemplate(ADMIN, { createdById: null }),
    ).not.toThrow();
    expect(() =>
      assertCanEditTemplate(TENANT_WIDE_CUSTOM, { createdById: 'x' }),
    ).not.toThrow();
  });

  it('lets a scoped manager edit only a template they created', () => {
    expect(() =>
      assertCanEditTemplate(MANAGER, { createdById: 'user-manager' }),
    ).not.toThrow();
    expect(
      (() => {
        try {
          assertCanEditTemplate(MANAGER, { createdById: 'someone-else' });
        } catch (error) {
          return error;
        }
        return null;
      })(),
    ).toMatchObject({ errorCode: 'PROJECT_LIFECYCLE_OUT_OF_SCOPE' });
    expect(() =>
      assertCanEditTemplate(MANAGER, { createdById: null }),
    ).toThrow();
  });
});

const DEFINITION = {
  phases: [
    {
      name: 'Plan',
      tasks: [{ title: 'Scope', estimateMinutes: 30 }, { title: 'Budget' }],
    },
  ],
};

function templateService(options: {
  template?: Record<string, unknown> | null;
  employeeId?: string | null;
  projectManagerEmployeeId?: string | null;
  entitlement?: () => Promise<void>;
}) {
  const created: string[] = [];
  const tx = {
    $executeRaw: jest.fn(async () => 1),
    // The locked row carries the project manager: scope is re-checked against it.
    $queryRaw: jest.fn(async () => [
      {
        status: 'ACTIVE',
        projectManagerEmployeeId: options.projectManagerEmployeeId ?? null,
      },
    ]),
    employee: {
      findFirst: jest.fn(async () =>
        options.employeeId ? { id: options.employeeId } : null,
      ),
    },
    workItem: {
      count: jest.fn(async () => 0),
      create: jest.fn(async (args: { data: { title: string } }) => {
        created.push(args.data.title);
        return { id: `wi-${created.length}` };
      }),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    workItemContributor: { create: jest.fn() },
    workItemDependency: { create: jest.fn() },
    projectTemplate: {
      findFirst: jest.fn(async () => options.template ?? null),
      update: jest.fn(async (args: { data: Record<string, unknown> }) => ({
        ...(options.template ?? {}),
        ...args.data,
      })),
    },
    project: { update: jest.fn(), updateMany: jest.fn() },
  };
  const prisma = {
    ...tx,
    employee: {
      findFirst: jest.fn(async () =>
        options.employeeId ? { id: options.employeeId } : null,
      ),
    },
    projectTemplate: {
      ...tx.projectTemplate,
      findMany: jest.fn(async () => []),
      create: jest.fn(),
    },
    $transaction: jest.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
  };
  const audit = { log: jest.fn(async () => undefined) };
  const projects = {
    findByIdForUser: jest.fn(async () => ({
      id: 'project-1',
      projectManagerEmployeeId: options.projectManagerEmployeeId ?? null,
    })),
  };
  const entitlements = {
    assertEntitled: jest.fn(options.entitlement ?? (async () => undefined)),
  };
  const service = new ProjectTemplatesService(
    prisma as never,
    audit as never,
    projects as never,
    { assertInWriteScope: jest.fn() } as never,
    entitlements as never,
  );
  return { service, prisma, tx, audit, projects, entitlements, created };
}

const TEMPLATE_ROW = {
  id: 'tpl-1',
  key: 'launch',
  name: 'Launch',
  definition: DEFINITION,
  isActive: true,
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe('editing a shared template', () => {
  it('refuses a scoped manager editing someone else’s template, before any write', async () => {
    const { service, tx, audit } = templateService({
      template: { ...TEMPLATE_ROW, createdById: 'someone-else' },
    });
    const error = await refusal(
      service.update(MANAGER, 'tpl-1', { name: 'Hijacked' }),
    );
    expect(error).toMatchObject({
      errorCode: 'PROJECT_LIFECYCLE_OUT_OF_SCOPE',
    });
    expect(tx.projectTemplate.update).not.toHaveBeenCalled();
    expect(audit.log).not.toHaveBeenCalled();
  });

  it('refuses a scoped manager editing a seeded template with no creator', async () => {
    const { service, tx } = templateService({
      template: { ...TEMPLATE_ROW, createdById: null },
    });
    const error = await refusal(
      service.update(MANAGER, 'tpl-1', { isActive: false }),
    );
    expect(error).toMatchObject({
      errorCode: 'PROJECT_LIFECYCLE_OUT_OF_SCOPE',
    });
    expect(tx.projectTemplate.update).not.toHaveBeenCalled();
  });

  it('lets a scoped manager edit a template they created', async () => {
    const { service, tx } = templateService({
      template: { ...TEMPLATE_ROW, createdById: 'user-manager' },
    });
    await service.update(MANAGER, 'tpl-1', { name: 'Mine, renamed' });
    expect(tx.projectTemplate.update).toHaveBeenCalledTimes(1);
  });

  it('lets a tenant-wide holder edit anyone’s template', async () => {
    const { service, tx } = templateService({
      template: { ...TEMPLATE_ROW, createdById: 'someone-else' },
    });
    await service.update(ADMIN, 'tpl-1', { name: 'Org standard' });
    expect(tx.projectTemplate.update).toHaveBeenCalledTimes(1);
  });

  it('looks the template up inside the caller’s tenant: a cross-tenant id is a 404', async () => {
    const { service, tx } = templateService({ template: null });
    const other = userOf(ROLE_KEYS.SYSTEM_ADMIN, 'user-admin', OTHER_TENANT);
    const error = await refusal(service.update(other, 'tpl-1', { name: 'x' }));
    expect(error).toBeInstanceOf(NotFoundException);
    expect(tx.projectTemplate.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'tpl-1', tenantId: OTHER_TENANT },
      }),
    );
    expect(tx.projectTemplate.update).not.toHaveBeenCalled();
  });

  it('an edit changes the template row only, never a project or a work item', async () => {
    const { service, tx } = templateService({
      template: { ...TEMPLATE_ROW, createdById: 'user-admin' },
    });
    await service.update(ADMIN, 'tpl-1', {
      definition: {
        phases: [{ name: 'Rewritten', tasks: [{ title: 'New' }] }],
      },
    });
    expect(tx.projectTemplate.update).toHaveBeenCalledTimes(1);
    expect(tx.project.update).not.toHaveBeenCalled();
    expect(tx.project.updateMany).not.toHaveBeenCalled();
    expect(tx.workItem.update).not.toHaveBeenCalled();
    expect(tx.workItem.updateMany).not.toHaveBeenCalled();
    expect(tx.workItem.create).not.toHaveBeenCalled();
  });
});

describe('applying a template', () => {
  it('copies the template into work items on the project and writes nothing back', async () => {
    const { service, tx, created } = templateService({
      template: { ...TEMPLATE_ROW, createdById: 'user-admin' },
    });
    const result = await service.apply(ADMIN, 'project-1', {
      templateId: 'tpl-1',
      runKey: 'run-1',
    });
    // One milestone for the phase and one task per template task: a copy, not a link.
    expect(created).toEqual(['Plan', 'Scope', 'Budget']);
    expect(result).toMatchObject({ phases: 1, tasks: 2 });
    for (const call of tx.workItem.create.mock.calls) {
      const data = (call[0] as { data: Record<string, unknown> }).data;
      expect(data.projectId).toBe('project-1');
      expect(data.tenantId).toBe(TENANT);
      expect(data).not.toHaveProperty('templateId');
    }
    expect(tx.projectTemplate.update).not.toHaveBeenCalled();
    expect(tx.project.update).not.toHaveBeenCalled();
  });

  it('lets a manager apply a template to the project they manage', async () => {
    const { service, created } = templateService({
      template: { ...TEMPLATE_ROW, createdById: 'someone-else' },
      employeeId: 'emp-1',
      projectManagerEmployeeId: 'emp-1',
    });
    await service.apply(MANAGER, 'project-1', {
      templateId: 'tpl-1',
      runKey: 'run-2',
    });
    expect(created.length).toBe(3);
  });

  it('refuses a manager of another project, before the template is even read', async () => {
    const { service, prisma, tx } = templateService({
      template: { ...TEMPLATE_ROW, createdById: 'user-manager' },
      employeeId: 'emp-1',
      projectManagerEmployeeId: 'emp-2',
    });
    const error = await refusal(
      service.apply(MANAGER, 'project-1', { templateId: 'tpl-1', runKey: 'r' }),
    );
    expect(error).toMatchObject({
      errorCode: 'PROJECT_LIFECYCLE_OUT_OF_SCOPE',
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.workItem.create).not.toHaveBeenCalled();
  });

  it('refuses without the projects entitlement (Starter): no lookup, no write', async () => {
    const { service, projects, prisma } = templateService({
      entitlement: async () => {
        throw new AppError('FEATURE_NOT_ENTITLED' as never);
      },
    });
    const error = await refusal(
      service.apply(ADMIN, 'project-1', { templateId: 'tpl-1', runKey: 'r' }),
    );
    expect(error).toBeDefined();
    expect(projects.findByIdForUser).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('closing a project', () => {
  function lifecycle(pm: string | null, employeeId: string | null) {
    const prisma = {
      ...prismaWithEmployee(employeeId),
      $transaction: jest.fn(),
    };
    const projects = {
      findByIdForUser: jest.fn(async () => ({
        id: 'project-1',
        projectManagerEmployeeId: pm,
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

  it.each(['start', 'close', 'reopen'] as const)(
    '%s refuses a manager of another project before opening a transaction',
    async (method) => {
      const { service, prisma } = lifecycle('emp-2', 'emp-1');
      const error = await refusal(
        (
          service[method] as (
            u: AuthenticatedUser,
            p: string,
            d: Record<string, unknown>,
          ) => Promise<unknown>
        )(MANAGER, 'project-1', {
          reviewNote: 'x',
          reassignToEmployeeId: undefined,
        }),
      );
      expect(error).toMatchObject({
        errorCode: 'PROJECT_LIFECYCLE_OUT_OF_SCOPE',
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it.each(['start', 'close', 'reopen'] as const)(
    '%s passes the scope check for the project manager (and for an administrator)',
    async (method) => {
      for (const [caller, pm] of [
        [MANAGER, 'emp-1'],
        [ADMIN, 'emp-2'],
      ] as const) {
        const { service, prisma } = lifecycle(pm, 'emp-1');
        prisma.$transaction.mockRejectedValue(new Error('reached-transaction'));
        const error = await refusal(
          (
            service[method] as (
              u: AuthenticatedUser,
              p: string,
              d: Record<string, unknown>,
            ) => Promise<unknown>
          )(caller, 'project-1', { cancelOpenItems: true }),
        );
        expect((error as Error | undefined)?.message).toBe(
          'reached-transaction',
        );
      }
    },
  );
});

/** What the guard would decide for a handler, for any user (not only system roles). */
function reaches(
  user: AuthenticatedUser,
  controller: { prototype: object },
  handler: string,
) {
  const reflector = new Reflector();
  const fn = (controller.prototype as Record<string, () => void>)[handler];
  return satisfiesPermissionRequirement(user, {
    legacyKeys: reflector.get<string[]>(REQUIRED_PERMISSIONS_KEY, fn) ?? [],
    rbac:
      reflector.get<RequiredRbacPermission[]>(
        REQUIRED_RBAC_PERMISSIONS_KEY,
        fn,
      ) ?? [],
  });
}

describe('custom roles and the role-privilege catalog', () => {
  it('lists both new entities, and every legacy key maps to its matrix row', () => {
    const entities = RBAC_ENTITIES.map((entity) => entity.key);
    expect(entities).toEqual(
      expect.arrayContaining(['project-costs', 'project-lifecycle']),
    );
    const keys = new Set(FOUNDATION_PERMISSION_DEFINITIONS.map((p) => p.key));
    for (const [entity, privilege, key] of [
      ['project-costs', 'READ', PERMISSION_KEYS.PROJECT_COSTS_READ],
      ['project-costs', 'MANAGE', PERMISSION_KEYS.PROJECT_COSTS_MANAGE],
      ['project-lifecycle', 'CREATE', PERMISSION_KEYS.PROJECT_LIFECYCLE_CREATE],
      ['project-lifecycle', 'WRITE', PERMISSION_KEYS.PROJECT_LIFECYCLE_UPDATE],
    ] as const) {
      expect(keys.has(key)).toBe(true);
      expect(matrixPrivilegeToPermissionKey(entity, privilege)).toBe(key);
      expect(legacyPermissionToMatrixPrivileges(key)).toContainEqual({
        entityKey: entity,
        privilege,
      });
    }
  });

  it('a role granted only project-costs.read reads cost, not rates, and not projects', async () => {
    const onlyCost = customUser(
      'user-cost',
      ['project-costs.read'],
      [[ENTITY_KEYS.PROJECT_COSTS, 'READ', SecurityAccessLevel.TENANT]],
    );
    expect(reaches(onlyCost, WorkLaborCostController, 'project')).toBe(true);
    expect(reaches(onlyCost, LaborRatesController, 'list')).toBe(false);
    expect(reaches(onlyCost, LaborRatesController, 'create')).toBe(false);
    expect(reaches(onlyCost, ProjectTemplatesController, 'list')).toBe(false);
    expect(reaches(onlyCost, ProjectLifecycleController, 'wbs')).toBe(false);
    expect(reaches(onlyCost, ProjectLifecycleController, 'close')).toBe(false);

    // And the service serves it with no projects privilege at all: the project is
    // looked up inside the tenant, the projects read scope is never consulted.
    const prisma = {
      project: { findFirst: jest.fn(async () => ({ name: 'Apollo' })) },
    };
    const projects = { findByIdForUser: jest.fn() };
    const service = new WorkLaborCostService(
      prisma as never,
      projects as never,
    );
    const resolve = (
      service as unknown as {
        resolveProject: (u: AuthenticatedUser, id: string) => Promise<unknown>;
      }
    ).resolveProject.bind(service);
    await expect(resolve(onlyCost, 'project-1')).resolves.toEqual({
      name: 'Apollo',
    });
    expect(prisma.project.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'project-1', tenantId: TENANT } }),
    );
    expect(projects.findByIdForUser).not.toHaveBeenCalled();
  });

  it('a cross-tenant project id is a 404 for a project-costs.read holder', async () => {
    const onlyCost = customUser(
      'user-cost',
      ['project-costs.read'],
      [[ENTITY_KEYS.PROJECT_COSTS, 'READ', SecurityAccessLevel.TENANT]],
    );
    const prisma = { project: { findFirst: jest.fn(async () => null) } };
    const service = new WorkLaborCostService(prisma as never, {} as never);
    const error = await refusal(
      (
        service as unknown as {
          resolveProject: (
            u: AuthenticatedUser,
            id: string,
          ) => Promise<unknown>;
        }
      ).resolveProject(onlyCost, 'project-in-tenant-b'),
    );
    expect(error).toBeInstanceOf(NotFoundException);
  });

  it('a narrower project-costs.read grant stays inside the projects read scope', async () => {
    const scopedCost = customUser(
      'user-cost',
      ['project-costs.read'],
      [[ENTITY_KEYS.PROJECT_COSTS, 'READ', SecurityAccessLevel.BUSINESS_UNIT]],
    );
    const prisma = { project: { findFirst: jest.fn() } };
    const projects = {
      findByIdForUser: jest.fn(async () => ({ name: 'Scoped' })),
    };
    const service = new WorkLaborCostService(
      prisma as never,
      projects as never,
    );
    await (
      service as unknown as {
        resolveProject: (u: AuthenticatedUser, id: string) => Promise<unknown>;
      }
    ).resolveProject(scopedCost, 'project-1');
    expect(projects.findByIdForUser).toHaveBeenCalledTimes(1);
    expect(prisma.project.findFirst).not.toHaveBeenCalled();
  });

  it('a custom role granted project-lifecycle.create/update reaches the lifecycle routes, and project-costs.manage reaches nothing today', () => {
    const lifecycle = customUser(
      'user-l',
      [
        'project-lifecycle.create',
        'project-lifecycle.update',
        'work-items.write',
      ],
      [
        [ENTITY_KEYS.PROJECT_LIFECYCLE, 'CREATE', SecurityAccessLevel.TENANT],
        [ENTITY_KEYS.PROJECT_LIFECYCLE, 'WRITE', SecurityAccessLevel.TENANT],
      ],
    );
    for (const handler of ['apply', 'start', 'close', 'reopen']) {
      expect(reaches(lifecycle, ProjectLifecycleController, handler)).toBe(
        true,
      );
    }
    for (const handler of ['create', 'update']) {
      expect(reaches(lifecycle, ProjectTemplatesController, handler)).toBe(
        true,
      );
    }
    // The old keys alone no longer open them: that is what the bootstrap backfill is for.
    const legacyOnly = customUser(
      'user-old',
      ['projects.update', 'projects.create', 'work-items.write'],
      [
        [ENTITY_KEYS.PROJECTS, 'WRITE', SecurityAccessLevel.TENANT],
        [ENTITY_KEYS.PROJECTS, 'CREATE', SecurityAccessLevel.TENANT],
      ],
    );
    expect(reaches(legacyOnly, ProjectLifecycleController, 'close')).toBe(
      false,
    );
  });
});

describe('entitlement still gates the controllers', () => {
  const reflector = new Reflector();
  it.each([
    [ProjectTemplatesController, TENANT_FEATURE_KEYS.WORK_MANAGEMENT],
    [ProjectLifecycleController, TENANT_FEATURE_KEYS.WORK_MANAGEMENT],
    [WorkLaborCostController, TENANT_FEATURE_KEYS.WORK_INTELLIGENCE],
    [LaborRatesController, TENANT_FEATURE_KEYS.WORK_INTELLIGENCE],
  ])('%p requires %s', (controller, feature) => {
    expect(reflector.get(REQUIRED_ENTITLEMENTS_KEY, controller)).toEqual([
      feature,
    ]);
  });
});
