/* eslint-disable @typescript-eslint/no-unsafe-assignment -- mocked storage in a spec */
import {
  RoleAccessLevel,
  SecurityAccessLevel,
  SecurityPrivilege,
} from '@prisma/client';
import { PERMISSION_KEYS } from '../../common/constants/permissions';
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import { PermissionBootstrapService } from './permission-bootstrap.service';

/*
 * ITEM-0254 (ADR-0034): the project-lifecycle backfill must never widen a custom
 * role beyond what its explicit projects rows already granted, and is ACTION-level:
 * projects.create yields only project-lifecycle.create, projects.update only
 * project-lifecycle.update, each at its own projects row's level.
 */
type Row = [SecurityPrivilege, SecurityAccessLevel];

function customRole(id: string, keys: string[], accessLevel: RoleAccessLevel) {
  return {
    id,
    accessLevel,
    rolePermissions: keys.map((key) => ({ permission: { key } })),
    miscPermissions: [],
  };
}

async function runBackfill(
  roles: ReturnType<typeof customRole>[],
  projectRows: Record<string, Row[]>,
) {
  const rolePrivilegeCreateMany = jest.fn(async (_args: unknown) => ({
    count: 1,
  }));
  const rolePermissionCreateMany = jest.fn(async (_args: unknown) => ({
    count: 1,
  }));
  const rolePrivilegeFindMany = jest.fn(
    async (args: { where: { roleId: { in: string[] } } }) =>
      args.where.roleId.in.flatMap((roleId) =>
        (projectRows[roleId] ?? []).map(([privilege, accessLevel]) => ({
          roleId,
          privilege,
          accessLevel,
        })),
      ),
  );
  const db = {
    permission: {
      createMany: jest.fn(),
      findMany: jest.fn(async () => [
        { id: 'perm-create', key: PERMISSION_KEYS.PROJECT_LIFECYCLE_CREATE },
        { id: 'perm-update', key: PERMISSION_KEYS.PROJECT_LIFECYCLE_UPDATE },
      ]),
    },
    role: {
      createMany: jest.fn(),
      updateMany: jest.fn(),
      findMany: jest
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(roles),
    },
    rolePermission: { createMany: rolePermissionCreateMany },
    rolePrivilege: {
      upsert: jest.fn(),
      updateMany: jest.fn(),
      createMany: rolePrivilegeCreateMany,
      findMany: rolePrivilegeFindMany,
    },
    roleMiscPermission: { upsert: jest.fn() },
  };
  await new PermissionBootstrapService(db as never).bootstrapTenantRbac(
    'tenant-a',
    db as never,
    'actor-1',
  );
  const lifecycleRows = rolePrivilegeCreateMany.mock.calls
    .flatMap(
      (call) => (call[0] as { data: Array<Record<string, unknown>> }).data,
    )
    .filter((row) => row.entityKey === ENTITY_KEYS.PROJECT_LIFECYCLE);
  const lifecycleCalls = rolePrivilegeCreateMany.mock.calls.filter((call) =>
    (call[0] as { data: Array<Record<string, unknown>> }).data.some(
      (row) => row.entityKey === ENTITY_KEYS.PROJECT_LIFECYCLE,
    ),
  );
  const permissionGrants = rolePermissionCreateMany.mock.calls
    .flatMap(
      (call) => (call[0] as { data: Array<Record<string, unknown>> }).data,
    )
    .filter((row) =>
      ['perm-create', 'perm-update'].includes(String(row.permissionId)),
    );
  return { lifecycleRows, lifecycleCalls, permissionGrants };
}

const W = SecurityPrivilege.WRITE;
const C = SecurityPrivilege.CREATE;

describe('project-lifecycle backfill for custom roles', () => {
  it('gives nothing to a role with legacy projects.update but no projects:WRITE row', async () => {
    const result = await runBackfill(
      [customRole('r1', ['projects.update'], RoleAccessLevel.TENANT)],
      { r1: [] },
    );
    expect(result.lifecycleRows).toEqual([]);
    expect(result.permissionGrants).toEqual([]);
  });

  it('gives nothing when the matching projects row is explicitly NONE, even with a wide role access level', async () => {
    const result = await runBackfill(
      [
        customRole('r1', ['projects.update'], RoleAccessLevel.TENANT),
        customRole('r2', ['projects.create'], RoleAccessLevel.TENANT),
      ],
      {
        r1: [
          [W, SecurityAccessLevel.NONE],
          [C, SecurityAccessLevel.TENANT],
        ],
        r2: [
          [C, SecurityAccessLevel.NONE],
          [W, SecurityAccessLevel.TENANT],
        ],
      },
    );
    expect(result.lifecycleRows).toEqual([]);
    expect(result.permissionGrants).toEqual([]);
  });

  it('projects.update + WRITE row gives ONLY project-lifecycle WRITE, at the WRITE row level, never CREATE', async () => {
    const result = await runBackfill(
      [customRole('r1', ['projects.update'], RoleAccessLevel.TENANT)],
      {
        r1: [
          [W, SecurityAccessLevel.BUSINESS_UNIT],
          [C, SecurityAccessLevel.TENANT],
        ],
      },
    );
    expect(result.lifecycleRows).toHaveLength(1);
    expect(result.lifecycleRows[0]).toMatchObject({
      tenantId: 'tenant-a',
      roleId: 'r1',
      entityKey: ENTITY_KEYS.PROJECT_LIFECYCLE,
      privilege: SecurityPrivilege.WRITE,
      accessLevel: SecurityAccessLevel.BUSINESS_UNIT,
    });
    expect(result.permissionGrants).toHaveLength(1);
    expect(result.permissionGrants[0]).toMatchObject({
      roleId: 'r1',
      permissionId: 'perm-update',
    });
  });

  it('projects.create + CREATE row gives ONLY project-lifecycle CREATE, at the CREATE row level, never WRITE', async () => {
    const result = await runBackfill(
      [customRole('r1', ['projects.create'], RoleAccessLevel.USER)],
      {
        r1: [
          [C, SecurityAccessLevel.TENANT],
          [W, SecurityAccessLevel.TENANT],
        ],
      },
    );
    expect(result.lifecycleRows).toHaveLength(1);
    expect(result.lifecycleRows[0]).toMatchObject({
      roleId: 'r1',
      privilege: SecurityPrivilege.CREATE,
      accessLevel: SecurityAccessLevel.TENANT,
    });
    expect(result.permissionGrants).toHaveLength(1);
    expect(result.permissionGrants[0]).toMatchObject({
      permissionId: 'perm-create',
    });
  });

  it('the two actions are independent: a role holding both gets each at its own level', async () => {
    const result = await runBackfill(
      [
        customRole(
          'r1',
          ['projects.create', 'projects.update'],
          RoleAccessLevel.TENANT,
        ),
      ],
      {
        r1: [
          [C, SecurityAccessLevel.TENANT],
          [W, SecurityAccessLevel.SELF],
        ],
      },
    );
    const byPrivilege = Object.fromEntries(
      result.lifecycleRows.map((row) => [row.privilege, row.accessLevel]),
    );
    expect(byPrivilege).toEqual({
      CREATE: SecurityAccessLevel.TENANT,
      WRITE: SecurityAccessLevel.SELF,
    });
  });

  it('a legacy key without its own matching row gains nothing from the other row', async () => {
    const result = await runBackfill(
      [customRole('r1', ['projects.update'], RoleAccessLevel.TENANT)],
      { r1: [[C, SecurityAccessLevel.TENANT]] },
    );
    expect(result.lifecycleRows).toEqual([]);
  });

  it('never escalates past its projects row even when role.accessLevel is TENANT', async () => {
    const result = await runBackfill(
      [customRole('r1', ['projects.update'], RoleAccessLevel.TENANT)],
      { r1: [[W, SecurityAccessLevel.SELF]] },
    );
    expect(result.lifecycleRows[0]).toMatchObject({
      accessLevel: SecurityAccessLevel.SELF,
    });
  });

  it('gives nothing to a role without the legacy keys', async () => {
    const result = await runBackfill(
      [customRole('r1', ['documents.read'], RoleAccessLevel.TENANT)],
      {
        r1: [
          [W, SecurityAccessLevel.TENANT],
          [C, SecurityAccessLevel.TENANT],
        ],
      },
    );
    expect(result.lifecycleRows).toEqual([]);
    expect(result.permissionGrants).toEqual([]);
  });

  it('is idempotent: every insert passes skipDuplicates, so a re-run adds no duplicates', async () => {
    const roles = [
      customRole(
        'r1',
        ['projects.update', 'projects.create'],
        RoleAccessLevel.TENANT,
      ),
    ];
    const result = await runBackfill(roles, {
      r1: [
        [W, SecurityAccessLevel.TENANT],
        [C, SecurityAccessLevel.TENANT],
      ],
    });
    expect(result.lifecycleCalls).toHaveLength(2);
    for (const call of result.lifecycleCalls) {
      expect(call[0]).toMatchObject({ skipDuplicates: true });
    }
  });
});
