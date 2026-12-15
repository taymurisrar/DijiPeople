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
 * role beyond what its explicit projects rows already granted.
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
  const rolePrivilegeCreateMany = jest.fn(async () => ({ count: 1 }));
  const rolePermissionCreateMany = jest.fn(async () => ({ count: 1 }));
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
        { id: 'perm-lifecycle', key: PERMISSION_KEYS.PROJECT_LIFECYCLE_MANAGE },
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
    .filter((row) => row.permissionId === 'perm-lifecycle');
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

  it('gives nothing when projects:WRITE is explicitly NONE, even with a wide role access level', async () => {
    const result = await runBackfill(
      [customRole('r1', ['projects.update'], RoleAccessLevel.TENANT)],
      {
        r1: [
          [W, SecurityAccessLevel.NONE],
          [C, SecurityAccessLevel.TENANT],
        ],
      },
    );
    expect(result.lifecycleRows).toEqual([]);
    expect(result.permissionGrants).toEqual([]);
  });

  it('gives the LOWEST of the CREATE/WRITE levels (BUSINESS_UNIT, not TENANT)', async () => {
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
      privilege: SecurityPrivilege.MANAGE,
      accessLevel: SecurityAccessLevel.BUSINESS_UNIT,
    });
    expect(result.permissionGrants).toHaveLength(1);
  });

  it('gives TENANT to a role whose WRITE row is TENANT', async () => {
    const result = await runBackfill(
      [customRole('r1', ['projects.create'], RoleAccessLevel.USER)],
      { r1: [[W, SecurityAccessLevel.TENANT]] },
    );
    expect(result.lifecycleRows[0]).toMatchObject({
      roleId: 'r1',
      accessLevel: SecurityAccessLevel.TENANT,
    });
  });

  it('never escalates past its projects rows even when role.accessLevel is TENANT', async () => {
    const result = await runBackfill(
      [customRole('r1', ['projects.update'], RoleAccessLevel.TENANT)],
      { r1: [[W, SecurityAccessLevel.OWN]] },
    );
    expect(result.lifecycleRows[0]).toMatchObject({
      accessLevel: SecurityAccessLevel.OWN,
    });
    expect(result.lifecycleRows[0]?.accessLevel).not.toBe(
      SecurityAccessLevel.TENANT,
    );
  });

  it('gives nothing to a role without the legacy keys', async () => {
    const result = await runBackfill(
      [customRole('r1', ['documents.read'], RoleAccessLevel.TENANT)],
      { r1: [[W, SecurityAccessLevel.TENANT]] },
    );
    expect(result.lifecycleRows).toEqual([]);
    expect(result.permissionGrants).toEqual([]);
  });

  it('is idempotent: both inserts pass skipDuplicates, so a re-run adds no duplicates', async () => {
    const roles = [
      customRole('r1', ['projects.update'], RoleAccessLevel.TENANT),
    ];
    const result = await runBackfill(roles, {
      r1: [[W, SecurityAccessLevel.TENANT]],
    });
    expect(result.lifecycleCalls).toHaveLength(1);
    expect(result.lifecycleCalls[0]?.[0]).toMatchObject({
      skipDuplicates: true,
    });
  });
});
