import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';

import { PrismaModule } from '../src/common/prisma/prisma.module';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { RequestContextModule } from '../src/common/request-context/request-context.module';
import { PermissionBootstrapService } from '../src/modules/permissions/permission-bootstrap.service';
import { FOUNDATION_PERMISSION_DEFINITIONS } from '../src/common/constants/permissions';
import { ROLE_KEYS } from '../src/common/constants/rbac-matrix';

/**
 * Permission propagation.
 *
 * `PermissionBootstrapService.bootstrapTenantRbac` is the single mechanism that
 * carries foundation permission definitions and standard-role mappings into a
 * tenant. `seed:config` runs it for every tenant, which is what `release:api`
 * invokes; auth flows run it for one tenant as a repair path.
 *
 * These tests cover the properties a release depends on: an existing tenant
 * gains newly-defined permissions, running it again changes nothing, a new
 * tenant is correct from the start, and nothing customer-specific is destroyed.
 */
describe('Permission propagation (e2e, DB-backed)', () => {
  jest.setTimeout(180_000);

  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let bootstrap: PermissionBootstrapService;

  const suffix = `perm-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const createdTenantIds: string[] = [];

  /** The Slice 1/2 keys that must reach every tenant. */
  const FOUNDATION_KEYS = [
    'integrations.read',
    'attendanceDevices.read',
    'attendanceDevices.manage',
    'attendanceMappings.read',
    'attendanceMappings.manage',
    'attendanceProvisioning.read',
    'attendanceProvisioning.manage',
    'gateways.read',
    'gateways.manage',
    'appDownloads.read',
    'appDownloads.manage',
  ];

  /**
   * `integrations.manage` is a MISC permission, not a foundation one. It lands
   * in RoleMiscPermission rather than Permission/RolePermission, and reaches the
   * auth context through the misc-permission merge in AuthAccessService.
   */
  const MISC_KEY = 'integrations.manage';

  async function createTenant(label: string): Promise<string> {
    const customerAccount = await prisma.customerAccount.findFirstOrThrow({
      select: { id: true },
    });

    const tenant = await prisma.tenant.create({
      data: {
        customerAccountId: customerAccount.id,
        name: `Perm test ${label} ${suffix}`,
        slug: `perm-test-${label}-${suffix}`,
        status: 'ACTIVE',
      },
    });
    createdTenantIds.push(tenant.id);
    return tenant.id;
  }

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        RequestContextModule,
        PrismaModule,
      ],
      providers: [PermissionBootstrapService],
    }).compile();
    await moduleRef.init();

    prisma = moduleRef.get(PrismaService);
    bootstrap = moduleRef.get(PermissionBootstrapService);
  });

  afterAll(async () => {
    // Tenant cascades remove permissions, roles and mappings.
    for (const tenantId of createdTenantIds) {
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    }
    await moduleRef.close();
  });

  describe('existing tenant upgrade', () => {
    let tenantId: string;
    let customRoleId: string;
    let customPermissionId: string;

    beforeAll(async () => {
      tenantId = await createTenant('existing');

      // Simulate a tenant provisioned before these permissions existed: bring it
      // up to date, then strip the new definitions back out.
      await bootstrap.bootstrapTenantRbac(tenantId);
      await prisma.permission.deleteMany({
        where: { tenantId, key: { in: FOUNDATION_KEYS } },
      });
      await prisma.roleMiscPermission.deleteMany({
        where: { tenantId, permissionKey: MISC_KEY },
      });

      // Customer-specific RBAC that must survive the sync untouched.
      const customPermission = await prisma.permission.create({
        data: {
          tenantId,
          key: `custom.thing.${suffix}`,
          name: `Custom thing ${suffix}`,
        },
      });
      customPermissionId = customPermission.id;

      const customRole = await prisma.role.create({
        data: {
          tenantId,
          key: `custom-role-${suffix}`,
          name: `Custom role ${suffix}`,
          roleType: 'CUSTOM',
          accessLevel: 'USER',
        },
      });
      customRoleId = customRole.id;

      await prisma.rolePermission.create({
        data: {
          tenantId,
          roleId: customRole.id,
          permissionId: customPermission.id,
        },
      });
    });

    it('starts without the new permission definitions', async () => {
      const before = await prisma.permission.count({
        where: { tenantId, key: { in: FOUNDATION_KEYS } },
      });
      expect(before).toBe(0);
    });

    it('adds every missing foundation permission when synchronised', async () => {
      await bootstrap.bootstrapTenantRbac(tenantId);

      const found = await prisma.permission.findMany({
        where: { tenantId, key: { in: FOUNDATION_KEYS } },
        select: { key: true },
      });

      expect(found.map((row) => row.key).sort()).toEqual(
        [...FOUNDATION_KEYS].sort(),
      );
    });

    it('grants the HR role the intended attendance-integration permissions', async () => {
      const hrRole = await prisma.role.findFirstOrThrow({
        where: { tenantId, key: ROLE_KEYS.HR },
        select: { id: true },
      });

      const granted = await prisma.rolePermission.findMany({
        where: {
          tenantId,
          roleId: hrRole.id,
          permission: { key: { in: FOUNDATION_KEYS } },
        },
        select: { permission: { select: { key: true } } },
      });

      const keys = granted.map((row) => row.permission.key);
      expect(keys).toEqual(
        expect.arrayContaining([
          'integrations.read',
          'attendanceDevices.manage',
          'attendanceMappings.manage',
          'attendanceProvisioning.manage',
          'gateways.manage',
          'appDownloads.read',
        ]),
      );

      // Publishing a platform release is not a tenant action.
      expect(keys).not.toContain('appDownloads.manage');
    });

    it('grants HR the misc integrations.manage permission', async () => {
      const hrRole = await prisma.role.findFirstOrThrow({
        where: { tenantId, key: ROLE_KEYS.HR },
        select: { id: true },
      });

      const misc = await prisma.roleMiscPermission.findFirst({
        where: { tenantId, roleId: hrRole.id, permissionKey: MISC_KEY },
        select: { enabled: true },
      });

      expect(misc?.enabled).toBe(true);
    });

    it('leaves the custom role and its grant untouched', async () => {
      const role = await prisma.role.findUnique({
        where: { id: customRoleId },
      });
      expect(role).not.toBeNull();
      expect(role?.roleType).toBe('CUSTOM');

      const permission = await prisma.permission.findUnique({
        where: { id: customPermissionId },
      });
      expect(permission).not.toBeNull();

      const grant = await prisma.rolePermission.findFirst({
        where: { roleId: customRoleId, permissionId: customPermissionId },
      });
      expect(grant).not.toBeNull();
    });
  });

  describe('idempotency', () => {
    let tenantId: string;

    beforeAll(async () => {
      tenantId = await createTenant('idempotent');
      await bootstrap.bootstrapTenantRbac(tenantId);
    });

    it('produces no duplicates when run repeatedly', async () => {
      const snapshot = async () => ({
        permissions: await prisma.permission.count({ where: { tenantId } }),
        roles: await prisma.role.count({ where: { tenantId } }),
        rolePermissions: await prisma.rolePermission.count({
          where: { tenantId },
        }),
        rolePrivileges: await prisma.rolePrivilege.count({
          where: { tenantId },
        }),
        miscPermissions: await prisma.roleMiscPermission.count({
          where: { tenantId },
        }),
      });

      const first = await snapshot();

      await bootstrap.bootstrapTenantRbac(tenantId);
      const second = await snapshot();

      await bootstrap.bootstrapTenantRbac(tenantId);
      const third = await snapshot();

      expect(second).toEqual(first);
      expect(third).toEqual(first);
    });

    it('keeps exactly one row per foundation permission key', async () => {
      const rows = await prisma.permission.groupBy({
        by: ['key'],
        where: { tenantId, key: { in: FOUNDATION_KEYS } },
        _count: { key: true },
      });

      expect(rows).toHaveLength(FOUNDATION_KEYS.length);
      for (const row of rows) {
        expect(row._count.key).toBe(1);
      }
    });
  });

  describe('new tenant bootstrap', () => {
    let tenantId: string;

    beforeAll(async () => {
      tenantId = await createTenant('fresh');
      await bootstrap.bootstrapTenantRbac(tenantId);
    });

    it('has every foundation permission definition present', async () => {
      const expected = FOUNDATION_PERMISSION_DEFINITIONS.map((p) => p.key);
      const actual = await prisma.permission.findMany({
        where: { tenantId },
        select: { key: true },
      });
      const actualKeys = new Set(actual.map((row) => row.key));

      const missing = expected.filter((key) => !actualKeys.has(key));
      expect(missing).toEqual([]);
    });

    it('has the attendance-integration permissions without a separate release step', async () => {
      const found = await prisma.permission.count({
        where: { tenantId, key: { in: FOUNDATION_KEYS } },
      });
      expect(found).toBe(FOUNDATION_KEYS.length);
    });

    it('creates the standard system roles', async () => {
      const roles = await prisma.role.findMany({
        where: { tenantId, isSystem: true },
        select: { key: true },
      });
      const keys = roles.map((role) => role.key);

      expect(keys).toEqual(
        expect.arrayContaining([
          ROLE_KEYS.GLOBAL_ADMIN,
          ROLE_KEYS.HR,
          ROLE_KEYS.EMPLOYEE,
        ]),
      );
    });
  });

  /**
   * ITEM-0254 / ADR-0034 on a REAL database. The unit spec drives the backfill
   * against a mock, which cannot prove that the stored rows come out as
   * intended or that a re-run is a no-op. An existing tenant is simulated as
   * one provisioned before project-lifecycle existed: its custom roles hold
   * only the legacy projects.* grants.
   */
  describe('existing tenant: project-lifecycle backfill preserves permissions', () => {
    let tenantId: string;
    const roles: Record<
      'createTeam' | 'updateNone' | 'explicitNone' | 'bystander',
      string
    > = {
      createTeam: '',
      updateNone: '',
      explicitNone: '',
      bystander: '',
    };

    async function legacyRole(
      label: string,
      legacyKeys: string[],
      projectRows: Array<{
        privilege: 'CREATE' | 'WRITE';
        level: 'NONE' | 'TEAM' | 'TENANT';
      }>,
    ): Promise<string> {
      const role = await prisma.role.create({
        data: {
          tenantId,
          key: `bf-${label}-${suffix}`,
          name: `Backfill ${label} ${suffix}`,
          roleType: 'CUSTOM',
          accessLevel: 'USER',
        },
      });
      for (const key of legacyKeys) {
        const permission = await prisma.permission.findFirstOrThrow({
          where: { tenantId, key },
        });
        await prisma.rolePermission.create({
          data: { tenantId, roleId: role.id, permissionId: permission.id },
        });
      }
      for (const row of projectRows) {
        await prisma.rolePrivilege.create({
          data: {
            tenantId,
            roleId: role.id,
            entityKey: 'projects',
            privilege: row.privilege,
            accessLevel: row.level,
          },
        });
      }
      return role.id;
    }

    const lifecycleRows = (roleId: string) =>
      prisma.rolePrivilege.findMany({
        where: { tenantId, roleId, entityKey: 'project-lifecycle' },
        select: { privilege: true, accessLevel: true },
        orderBy: { privilege: 'asc' },
      });
    const lifecycleGrants = async (roleId: string) =>
      (
        await prisma.rolePermission.findMany({
          where: {
            tenantId,
            roleId,
            permission: { key: { startsWith: 'project-lifecycle.' } },
          },
          select: { permission: { select: { key: true } } },
        })
      )
        .map((row) => row.permission.key)
        .sort();

    beforeAll(async () => {
      tenantId = await createTenant('lifecycle');
      await bootstrap.bootstrapTenantRbac(tenantId);
      // A tenant from before the split: the lifecycle permission rows do not exist yet.
      await prisma.permission.deleteMany({
        where: { tenantId, key: { startsWith: 'project-lifecycle.' } },
      });

      roles.createTeam = await legacyRole(
        'create-team',
        ['projects.create'],
        [{ privilege: 'CREATE', level: 'TEAM' }],
      );
      roles.updateNone = await legacyRole(
        'update-none',
        ['projects.update'],
        [{ privilege: 'WRITE', level: 'NONE' }],
      );
      roles.explicitNone = await legacyRole(
        'explicit-none',
        ['projects.create'],
        [{ privilege: 'CREATE', level: 'TENANT' }],
      );
      // An explicit NONE on the new entity is an admin decision and must survive.
      await prisma.rolePrivilege.create({
        data: {
          tenantId,
          roleId: roles.explicitNone,
          entityKey: 'project-lifecycle',
          privilege: 'CREATE',
          accessLevel: 'NONE',
        },
      });
      roles.bystander = await legacyRole('bystander', [], []);
    });

    it('grants only the matching action, at the matching row level', async () => {
      await bootstrap.bootstrapTenantRbac(tenantId);

      expect(await lifecycleRows(roles.createTeam)).toEqual([
        { privilege: 'CREATE', accessLevel: 'TEAM' },
      ]);
      expect(await lifecycleGrants(roles.createTeam)).toEqual([
        'project-lifecycle.create',
      ]);
    });

    it('grants nothing when the projects row is NONE, and nothing to a role without the legacy key', async () => {
      expect(await lifecycleRows(roles.updateNone)).toEqual([]);
      expect(await lifecycleGrants(roles.updateNone)).toEqual([]);
      expect(await lifecycleRows(roles.bystander)).toEqual([]);
      expect(await lifecycleGrants(roles.bystander)).toEqual([]);
    });

    it('never overwrites an explicit row an administrator already set', async () => {
      expect(await lifecycleRows(roles.explicitNone)).toEqual([
        { privilege: 'CREATE', accessLevel: 'NONE' },
      ]);
    });

    it('keeps every legacy grant and projects row it started with', async () => {
      const legacy = await prisma.rolePermission.findMany({
        where: {
          tenantId,
          roleId: roles.createTeam,
          permission: { key: 'projects.create' },
        },
      });
      expect(legacy).toHaveLength(1);
      const row = await prisma.rolePrivilege.findFirstOrThrow({
        where: {
          tenantId,
          roleId: roles.createTeam,
          entityKey: 'projects',
          privilege: 'CREATE',
        },
      });
      expect(row.accessLevel).toBe('TEAM');
    });

    it('is a no-op on the second and third run', async () => {
      const snapshot = async () => ({
        privileges: await prisma.rolePrivilege.findMany({
          where: { tenantId },
          select: {
            roleId: true,
            entityKey: true,
            privilege: true,
            accessLevel: true,
          },
          orderBy: [
            { roleId: 'asc' },
            { entityKey: 'asc' },
            { privilege: 'asc' },
          ],
        }),
        permissions: await prisma.rolePermission.count({ where: { tenantId } }),
      });
      const first = await snapshot();
      await bootstrap.bootstrapTenantRbac(tenantId);
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await snapshot()).toEqual(first);
    });
  });

  /**
   * DP-MASTER WP-37.S1 on a REAL database: an existing tenant provisioned before
   * quality contracts existed has no work-quality permission rows. Re-running
   * bootstrap must give the system roles exactly what the matrix says (a manager
   * reads and reviews, HR also manages, an employee gets nothing), keep a custom
   * role's explicit rows untouched, and be a no-op the second time.
   */
  describe('existing tenant: work-quality backfill', () => {
    let tenantId: string;
    let customRoleId: string;

    const privilegesOf = async (roleKey: string) => {
      const role = await prisma.role.findFirstOrThrow({
        where: { tenantId, key: roleKey },
        select: { id: true },
      });
      return (
        await prisma.rolePrivilege.findMany({
          where: { tenantId, roleId: role.id, entityKey: 'work-quality' },
          select: { privilege: true, accessLevel: true },
          orderBy: { privilege: 'asc' },
        })
      )
        .filter((r) => r.accessLevel !== 'NONE')
        .map((r) => `${r.privilege}:${r.accessLevel}`)
        .sort();
    };
    const grantsOf = async (roleKey: string) => {
      const role = await prisma.role.findFirstOrThrow({
        where: { tenantId, key: roleKey },
        select: { id: true },
      });
      return (
        await prisma.rolePermission.findMany({
          where: {
            tenantId,
            roleId: role.id,
            permission: { key: { startsWith: 'work-quality.' } },
          },
          select: { permission: { select: { key: true } } },
        })
      )
        .map((r) => r.permission.key)
        .sort();
    };

    beforeAll(async () => {
      tenantId = await createTenant('quality');
      await bootstrap.bootstrapTenantRbac(tenantId);
      // A tenant from before quality contracts: no rows of any kind for them.
      await prisma.rolePrivilege.deleteMany({
        where: { tenantId, entityKey: 'work-quality' },
      });
      await prisma.rolePermission.deleteMany({
        where: {
          tenantId,
          permission: { key: { startsWith: 'work-quality.' } },
        },
      });
      await prisma.permission.deleteMany({
        where: { tenantId, key: { startsWith: 'work-quality.' } },
      });
      const custom = await prisma.role.create({
        data: {
          tenantId,
          key: `wq-custom-${suffix}`,
          name: `WQ custom ${suffix}`,
          roleType: 'CUSTOM',
          accessLevel: 'USER',
        },
        select: { id: true },
      });
      customRoleId = custom.id;
      // An administrator's explicit decision on the new entity must survive.
      await prisma.rolePrivilege.create({
        data: {
          tenantId,
          roleId: customRoleId,
          entityKey: 'work-quality',
          privilege: 'READ',
          accessLevel: 'NONE',
        },
      });
    });

    it('gives each system role what the matrix says, and an employee nothing', async () => {
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await privilegesOf(ROLE_KEYS.MANAGER)).toEqual([
        'APPROVE:PARENT_CHILD_BUSINESS_UNIT',
        'READ:PARENT_CHILD_BUSINESS_UNIT',
      ]);
      expect(await grantsOf(ROLE_KEYS.MANAGER)).toEqual([
        'work-quality.read',
        'work-quality.review',
      ]);
      expect(await grantsOf(ROLE_KEYS.HR)).toEqual([
        'work-quality.manage',
        'work-quality.read',
        'work-quality.review',
      ]);
      expect(await grantsOf(ROLE_KEYS.CEO)).toEqual(['work-quality.read']);
      expect(await privilegesOf(ROLE_KEYS.EMPLOYEE)).toEqual([]);
      expect(await grantsOf(ROLE_KEYS.EMPLOYEE)).toEqual([]);
    });

    it('never overwrites an explicit row an administrator already set', async () => {
      const rows = await prisma.rolePrivilege.findMany({
        where: { tenantId, roleId: customRoleId, entityKey: 'work-quality' },
        select: { privilege: true, accessLevel: true },
      });
      expect(rows).toEqual([{ privilege: 'READ', accessLevel: 'NONE' }]);
    });

    it('is a no-op on the second and third run', async () => {
      const snapshot = async () =>
        prisma.rolePrivilege.findMany({
          where: { tenantId, entityKey: 'work-quality' },
          select: { roleId: true, privilege: true, accessLevel: true },
          orderBy: [{ roleId: 'asc' }, { privilege: 'asc' }],
        });
      const first = await snapshot();
      await bootstrap.bootstrapTenantRbac(tenantId);
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await snapshot()).toEqual(first);
    });
  });

  /**
   * DP-MASTER WP-38.S3 (owner decision D) on a REAL database: a tenant provisioned
   * before equipment downtime existed has no work-downtime permission rows. Re-running
   * bootstrap gives the system roles exactly what the matrix says (managers and HR
   * read and manage, the CEO reads, an employee gets nothing), keeps a custom role's
   * explicit decision, and is a no-op the second time.
   */
  describe('existing tenant: work-downtime backfill', () => {
    let tenantId: string;
    let customRoleId: string;

    const roleId = async (roleKey: string) =>
      (
        await prisma.role.findFirstOrThrow({
          where: { tenantId, key: roleKey },
          select: { id: true },
        })
      ).id;
    const privilegesOf = async (roleKey: string) =>
      (
        await prisma.rolePrivilege.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            entityKey: 'work-downtime',
          },
          select: { privilege: true, accessLevel: true },
        })
      )
        .filter((r) => r.accessLevel !== 'NONE')
        .map((r) => `${r.privilege}:${r.accessLevel}`)
        .sort();
    const grantsOf = async (roleKey: string) =>
      (
        await prisma.rolePermission.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            permission: { key: { startsWith: 'work-downtime.' } },
          },
          select: { permission: { select: { key: true } } },
        })
      )
        .map((r) => r.permission.key)
        .sort();

    beforeAll(async () => {
      tenantId = await createTenant('downtime');
      await bootstrap.bootstrapTenantRbac(tenantId);
      // A tenant from before downtime existed: no rows of any kind for it.
      await prisma.rolePrivilege.deleteMany({
        where: { tenantId, entityKey: 'work-downtime' },
      });
      await prisma.rolePermission.deleteMany({
        where: {
          tenantId,
          permission: { key: { startsWith: 'work-downtime.' } },
        },
      });
      await prisma.permission.deleteMany({
        where: { tenantId, key: { startsWith: 'work-downtime.' } },
      });
      const custom = await prisma.role.create({
        data: {
          tenantId,
          key: `wd-custom-${suffix}`,
          name: `WD custom ${suffix}`,
          roleType: 'CUSTOM',
          accessLevel: 'USER',
        },
        select: { id: true },
      });
      customRoleId = custom.id;
      await prisma.rolePrivilege.create({
        data: {
          tenantId,
          roleId: customRoleId,
          entityKey: 'work-downtime',
          privilege: 'READ',
          accessLevel: 'NONE',
        },
      });
    });

    it('starts with no downtime definitions for the tenant', async () => {
      expect(
        await prisma.permission.count({
          where: { tenantId, key: { startsWith: 'work-downtime.' } },
        }),
      ).toBe(0);
    });

    it('gives each system role what the matrix says, and an employee only the right to report', async () => {
      await bootstrap.bootstrapTenantRbac(tenantId);
      for (const role of [ROLE_KEYS.MANAGER, ROLE_KEYS.HR]) {
        expect(await grantsOf(role)).toEqual([
          'work-downtime.manage',
          'work-downtime.read',
        ]);
      }
      expect(await grantsOf(ROLE_KEYS.CEO)).toEqual(['work-downtime.read']);
      expect(await privilegesOf(ROLE_KEYS.MANAGER)).toEqual(
        expect.arrayContaining(['READ:PARENT_CHILD_BUSINESS_UNIT']),
      );
      expect(await privilegesOf(ROLE_KEYS.MANAGER)).not.toEqual([]);
      // Owner-approved self-reporting: an employee reports their OWN downtime for review
      // and holds neither read nor manage, so reaches no one else's events.
      expect(await privilegesOf(ROLE_KEYS.EMPLOYEE)).toEqual(['CREATE:SELF']);
      expect(await grantsOf(ROLE_KEYS.EMPLOYEE)).toEqual([
        'work-downtime.report',
      ]);
      for (const role of [ROLE_KEYS.MANAGER, ROLE_KEYS.HR, ROLE_KEYS.CEO]) {
        expect(await grantsOf(role)).not.toContain('work-downtime.report');
      }
    });

    it('never overwrites an explicit row an administrator already set', async () => {
      const rows = await prisma.rolePrivilege.findMany({
        where: { tenantId, roleId: customRoleId, entityKey: 'work-downtime' },
        select: { privilege: true, accessLevel: true },
      });
      expect(rows).toEqual([{ privilege: 'READ', accessLevel: 'NONE' }]);
    });

    it('is a no-op on the second and third run', async () => {
      const snapshot = async () =>
        prisma.rolePrivilege.findMany({
          where: { tenantId, entityKey: 'work-downtime' },
          select: { roleId: true, privilege: true, accessLevel: true },
          orderBy: [{ roleId: 'asc' }, { privilege: 'asc' }],
        });
      const first = await snapshot();
      await bootstrap.bootstrapTenantRbac(tenantId);
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await snapshot()).toEqual(first);
    });
  });

  /**
   * DP-MASTER WP-37.S2 on a REAL database: an existing tenant provisioned before
   * incidents existed has no work-incidents rows. Re-running bootstrap gives the system
   * roles exactly what the matrix says: every role may report, a manager reads and
   * investigates, HR also manages, the CEO reads. A manager is NOT given manage, so a
   * reporter's line manager cannot assign, verify, close or void.
   */
  describe('existing tenant: work-incidents backfill', () => {
    let tenantId: string;
    let customRoleId: string;

    const roleId = async (roleKey: string) =>
      (
        await prisma.role.findFirstOrThrow({
          where: { tenantId, key: roleKey },
          select: { id: true },
        })
      ).id;
    const privilegesOf = async (roleKey: string) =>
      (
        await prisma.rolePrivilege.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            entityKey: 'work-incidents',
          },
          select: { privilege: true, accessLevel: true },
        })
      )
        .filter((r) => r.accessLevel !== 'NONE')
        .map((r) => `${r.privilege}:${r.accessLevel}`)
        .sort();
    const grantsOf = async (roleKey: string) =>
      (
        await prisma.rolePermission.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            permission: { key: { startsWith: 'work-incidents.' } },
          },
          select: { permission: { select: { key: true } } },
        })
      )
        .map((r) => r.permission.key)
        .sort();

    beforeAll(async () => {
      tenantId = await createTenant('incidents');
      await bootstrap.bootstrapTenantRbac(tenantId);
      // A tenant from before incidents existed: no rows of any kind for them.
      await prisma.rolePrivilege.deleteMany({
        where: { tenantId, entityKey: 'work-incidents' },
      });
      await prisma.rolePermission.deleteMany({
        where: {
          tenantId,
          permission: { key: { startsWith: 'work-incidents.' } },
        },
      });
      await prisma.permission.deleteMany({
        where: { tenantId, key: { startsWith: 'work-incidents.' } },
      });
      const custom = await prisma.role.create({
        data: {
          tenantId,
          key: `wi-custom-${suffix}`,
          name: `WI custom ${suffix}`,
          roleType: 'CUSTOM',
          accessLevel: 'USER',
        },
        select: { id: true },
      });
      customRoleId = custom.id;
      await prisma.rolePrivilege.create({
        data: {
          tenantId,
          roleId: customRoleId,
          entityKey: 'work-incidents',
          privilege: 'READ',
          accessLevel: 'NONE',
        },
      });
    });

    it('starts with no incident definitions for the tenant', async () => {
      expect(
        await prisma.permission.count({
          where: { tenantId, key: { startsWith: 'work-incidents.' } },
        }),
      ).toBe(0);
    });

    it('gives each system role what the matrix says, and every role the right to report', async () => {
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await grantsOf(ROLE_KEYS.MANAGER)).toEqual([
        'work-incidents.investigate',
        'work-incidents.read',
        'work-incidents.report',
      ]);
      expect(await privilegesOf(ROLE_KEYS.MANAGER)).toEqual([
        'CREATE:SELF',
        'READ:PARENT_CHILD_BUSINESS_UNIT',
        'WRITE:PARENT_CHILD_BUSINESS_UNIT',
      ]);
      expect(await grantsOf(ROLE_KEYS.HR)).toEqual([
        'work-incidents.investigate',
        'work-incidents.manage',
        'work-incidents.read',
        'work-incidents.report',
      ]);
      expect(await grantsOf(ROLE_KEYS.CEO)).toEqual([
        'work-incidents.read',
        'work-incidents.report',
      ]);
      expect(await privilegesOf(ROLE_KEYS.EMPLOYEE)).toEqual(['CREATE:SELF']);
      expect(await grantsOf(ROLE_KEYS.EMPLOYEE)).toEqual([
        'work-incidents.report',
      ]);
      for (const role of [ROLE_KEYS.RECRUITER, ROLE_KEYS.PAYROLL_MANAGER]) {
        expect(await grantsOf(role)).toEqual(['work-incidents.report']);
      }
    });

    it('never overwrites an explicit row an administrator already set', async () => {
      const rows = await prisma.rolePrivilege.findMany({
        where: { tenantId, roleId: customRoleId, entityKey: 'work-incidents' },
        select: { privilege: true, accessLevel: true },
      });
      expect(rows).toEqual([{ privilege: 'READ', accessLevel: 'NONE' }]);
    });

    it('is a no-op on the second and third run', async () => {
      const snapshot = async () =>
        prisma.rolePrivilege.findMany({
          where: { tenantId, entityKey: 'work-incidents' },
          select: { roleId: true, privilege: true, accessLevel: true },
          orderBy: [{ roleId: 'asc' }, { privilege: 'asc' }],
        });
      const first = await snapshot();
      await bootstrap.bootstrapTenantRbac(tenantId);
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await snapshot()).toEqual(first);
    });
  });

  /**
   * DP-MASTER WP-12.S1 on a REAL database: a tenant provisioned before the skill
   * catalogue existed has no `skills` rows. Re-running bootstrap gives every system role
   * the right to READ the catalogue and only HR and the administrators the right to
   * MANAGE it; a manager reads but cannot define, archive, scale or map.
   */
  describe('existing tenant: skills backfill', () => {
    let tenantId: string;

    const roleId = async (roleKey: string) =>
      (
        await prisma.role.findFirstOrThrow({
          where: { tenantId, key: roleKey },
          select: { id: true },
        })
      ).id;
    const privilegesOf = async (roleKey: string) =>
      (
        await prisma.rolePrivilege.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            entityKey: 'skills',
          },
          select: { privilege: true, accessLevel: true },
        })
      )
        .filter((r) => r.accessLevel !== 'NONE')
        .map((r) => `${r.privilege}:${r.accessLevel}`)
        .sort();
    const grantsOf = async (roleKey: string) =>
      (
        await prisma.rolePermission.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            permission: { key: { startsWith: 'skills.' } },
          },
          select: { permission: { select: { key: true } } },
        })
      )
        .map((r) => r.permission.key)
        .sort();

    beforeAll(async () => {
      tenantId = await createTenant('skills');
      await bootstrap.bootstrapTenantRbac(tenantId);
      // A tenant from before the catalogue existed: no rows of any kind for it.
      await prisma.rolePrivilege.deleteMany({
        where: { tenantId, entityKey: 'skills' },
      });
      await prisma.rolePermission.deleteMany({
        where: { tenantId, permission: { key: { startsWith: 'skills.' } } },
      });
      await prisma.permission.deleteMany({
        where: { tenantId, key: { startsWith: 'skills.' } },
      });
    });

    it('starts with no skills definitions for the tenant', async () => {
      expect(
        await prisma.permission.count({
          where: { tenantId, key: { startsWith: 'skills.' } },
        }),
      ).toBe(0);
    });

    it('gives every role the catalogue read and only HR the management', async () => {
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await grantsOf(ROLE_KEYS.HR)).toEqual([
        'skills.manage',
        'skills.read',
      ]);
      expect(await privilegesOf(ROLE_KEYS.HR)).toEqual([
        'MANAGE:ORGANIZATION',
        'READ:ORGANIZATION',
      ]);
      for (const role of [
        ROLE_KEYS.MANAGER,
        ROLE_KEYS.CEO,
        ROLE_KEYS.EMPLOYEE,
        ROLE_KEYS.RECRUITER,
        ROLE_KEYS.PAYROLL_MANAGER,
      ]) {
        expect({ role, grants: await grantsOf(role) }).toEqual({
          role,
          grants: ['skills.read'],
        });
      }
      expect(await privilegesOf(ROLE_KEYS.EMPLOYEE)).toEqual(['READ:SELF']);
      expect(await privilegesOf(ROLE_KEYS.MANAGER)).toEqual([
        'READ:PARENT_CHILD_BUSINESS_UNIT',
      ]);
    });

    it('is a no-op on the second and third run', async () => {
      const snapshot = async () =>
        prisma.rolePrivilege.findMany({
          where: { tenantId, entityKey: 'skills' },
          select: { roleId: true, privilege: true, accessLevel: true },
          orderBy: [{ roleId: 'asc' }, { privilege: 'asc' }],
        });
      const first = await snapshot();
      await bootstrap.bootstrapTenantRbac(tenantId);
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await snapshot()).toEqual(first);
    });
  });

  /**
   * DP-MASTER WP-12.S3 on a REAL database: a tenant provisioned before the training
   * catalogue existed has no `training` rows. Re-running bootstrap gives every system role
   * the right to READ the catalogue and only HR and the administrators the right to
   * MANAGE it; a manager reads but cannot define, archive, scale or map.
   */
  describe('existing tenant: training backfill', () => {
    let tenantId: string;

    const roleId = async (roleKey: string) =>
      (
        await prisma.role.findFirstOrThrow({
          where: { tenantId, key: roleKey },
          select: { id: true },
        })
      ).id;
    const privilegesOf = async (roleKey: string) =>
      (
        await prisma.rolePrivilege.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            entityKey: 'training',
          },
          select: { privilege: true, accessLevel: true },
        })
      )
        .filter((r) => r.accessLevel !== 'NONE')
        .map((r) => `${r.privilege}:${r.accessLevel}`)
        .sort();
    const grantsOf = async (roleKey: string) =>
      (
        await prisma.rolePermission.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            permission: { key: { startsWith: 'training.' } },
          },
          select: { permission: { select: { key: true } } },
        })
      )
        .map((r) => r.permission.key)
        .sort();

    beforeAll(async () => {
      tenantId = await createTenant('training');
      await bootstrap.bootstrapTenantRbac(tenantId);
      // A tenant from before the catalogue existed: no rows of any kind for it.
      await prisma.rolePrivilege.deleteMany({
        where: { tenantId, entityKey: 'training' },
      });
      await prisma.rolePermission.deleteMany({
        where: { tenantId, permission: { key: { startsWith: 'training.' } } },
      });
      await prisma.permission.deleteMany({
        where: { tenantId, key: { startsWith: 'training.' } },
      });
    });

    it('starts with no training definitions for the tenant', async () => {
      expect(
        await prisma.permission.count({
          where: { tenantId, key: { startsWith: 'training.' } },
        }),
      ).toBe(0);
    });

    it('gives every role the catalogue read, HR the management, and HR and managers the assigning', async () => {
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await grantsOf(ROLE_KEYS.HR)).toEqual([
        'training.assign',
        'training.manage',
        'training.read',
      ]);
      expect(await privilegesOf(ROLE_KEYS.HR)).toEqual([
        'ASSIGN:ORGANIZATION',
        'MANAGE:ORGANIZATION',
        'READ:ORGANIZATION',
      ]);
      expect(await grantsOf(ROLE_KEYS.MANAGER)).toEqual([
        'training.assign',
        'training.read',
      ]);
      for (const role of [
        ROLE_KEYS.CEO,
        ROLE_KEYS.EMPLOYEE,
        ROLE_KEYS.RECRUITER,
        ROLE_KEYS.PAYROLL_MANAGER,
      ]) {
        expect({ role, grants: await grantsOf(role) }).toEqual({
          role,
          grants: ['training.read'],
        });
      }
      expect(await privilegesOf(ROLE_KEYS.EMPLOYEE)).toEqual(['READ:SELF']);
      expect(await privilegesOf(ROLE_KEYS.MANAGER)).toEqual([
        'ASSIGN:PARENT_CHILD_BUSINESS_UNIT',
        'READ:PARENT_CHILD_BUSINESS_UNIT',
      ]);
    });

    it('is a no-op on the second and third run', async () => {
      const snapshot = async () =>
        prisma.rolePrivilege.findMany({
          where: { tenantId, entityKey: 'training' },
          select: { roleId: true, privilege: true, accessLevel: true },
          orderBy: [{ roleId: 'asc' }, { privilege: 'asc' }],
        });
      const first = await snapshot();
      await bootstrap.bootstrapTenantRbac(tenantId);
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await snapshot()).toEqual(first);
    });
  });

  /**
   * DP-MASTER WP-12.S6 on a REAL database: a tenant provisioned before certificates existed
   * gets them on re-bootstrap. Every role reads and submits its own; only HR (and the
   * administrators) manage; the run is idempotent.
   */
  describe('existing tenant: certifications backfill', () => {
    let tenantId: string;
    const roleId = async (roleKey: string) =>
      (
        await prisma.role.findFirstOrThrow({
          where: { tenantId, key: roleKey },
          select: { id: true },
        })
      ).id;
    const privilegesOf = async (roleKey: string) =>
      (
        await prisma.rolePrivilege.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            entityKey: 'certifications',
          },
          select: { privilege: true, accessLevel: true },
        })
      )
        .filter((r) => r.accessLevel !== 'NONE')
        .map((r) => `${r.privilege}:${r.accessLevel}`)
        .sort();
    const grantsOf = async (roleKey: string) =>
      (
        await prisma.rolePermission.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            permission: { key: { startsWith: 'certifications.' } },
          },
          select: { permission: { select: { key: true } } },
        })
      )
        .map((r) => r.permission.key)
        .sort();

    beforeAll(async () => {
      tenantId = await createTenant('certifications');
      await bootstrap.bootstrapTenantRbac(tenantId);
      await prisma.rolePrivilege.deleteMany({
        where: { tenantId, entityKey: 'certifications' },
      });
      await prisma.rolePermission.deleteMany({
        where: {
          tenantId,
          permission: { key: { startsWith: 'certifications.' } },
        },
      });
      await prisma.permission.deleteMany({
        where: { tenantId, key: { startsWith: 'certifications.' } },
      });
    });

    it('gives every role read and submit, and only HR the management', async () => {
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await grantsOf(ROLE_KEYS.HR)).toEqual([
        'certifications.manage',
        'certifications.read',
        'certifications.submit',
      ]);
      expect(await privilegesOf(ROLE_KEYS.HR)).toEqual([
        'CREATE:ORGANIZATION',
        'MANAGE:ORGANIZATION',
        'READ:ORGANIZATION',
      ]);
      for (const role of [
        ROLE_KEYS.MANAGER,
        ROLE_KEYS.CEO,
        ROLE_KEYS.EMPLOYEE,
        ROLE_KEYS.RECRUITER,
        ROLE_KEYS.PAYROLL_MANAGER,
      ]) {
        expect({ role, grants: await grantsOf(role) }).toEqual({
          role,
          grants: ['certifications.read', 'certifications.submit'],
        });
      }
      expect(await privilegesOf(ROLE_KEYS.EMPLOYEE)).toEqual([
        'CREATE:SELF',
        'READ:SELF',
      ]);
    });

    it('is a no-op on the second and third run', async () => {
      const snapshot = async () =>
        prisma.rolePrivilege.findMany({
          where: { tenantId, entityKey: 'certifications' },
          select: { roleId: true, privilege: true, accessLevel: true },
          orderBy: [{ roleId: 'asc' }, { privilege: 'asc' }],
        });
      const first = await snapshot();
      await bootstrap.bootstrapTenantRbac(tenantId);
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await snapshot()).toEqual(first);
    });
  });

  /**
   * DP-MASTER WP-12.S8 on a REAL database: a tenant provisioned before development plans existed
   * gets them on re-bootstrap. Every role reads and submits its own; only HR (and the
   * administrators) manage; the run is idempotent.
   */
  describe('existing tenant: development backfill', () => {
    let tenantId: string;
    const roleId = async (roleKey: string) =>
      (
        await prisma.role.findFirstOrThrow({
          where: { tenantId, key: roleKey },
          select: { id: true },
        })
      ).id;
    const privilegesOf = async (roleKey: string) =>
      (
        await prisma.rolePrivilege.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            entityKey: 'development',
          },
          select: { privilege: true, accessLevel: true },
        })
      )
        .filter((r) => r.accessLevel !== 'NONE')
        .map((r) => `${r.privilege}:${r.accessLevel}`)
        .sort();
    const grantsOf = async (roleKey: string) =>
      (
        await prisma.rolePermission.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            permission: { key: { startsWith: 'development.' } },
          },
          select: { permission: { select: { key: true } } },
        })
      )
        .map((r) => r.permission.key)
        .sort();

    beforeAll(async () => {
      tenantId = await createTenant('development');
      await bootstrap.bootstrapTenantRbac(tenantId);
      await prisma.rolePrivilege.deleteMany({
        where: { tenantId, entityKey: 'development' },
      });
      await prisma.rolePermission.deleteMany({
        where: {
          tenantId,
          permission: { key: { startsWith: 'development.' } },
        },
      });
      await prisma.permission.deleteMany({
        where: { tenantId, key: { startsWith: 'development.' } },
      });
    });

    it('gives every role read and submit, and only HR the management', async () => {
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await grantsOf(ROLE_KEYS.HR)).toEqual([
        'development.manage',
        'development.read',
        'development.submit',
      ]);
      expect(await privilegesOf(ROLE_KEYS.HR)).toEqual([
        'CREATE:ORGANIZATION',
        'MANAGE:ORGANIZATION',
        'READ:ORGANIZATION',
      ]);
      for (const role of [
        ROLE_KEYS.MANAGER,
        ROLE_KEYS.CEO,
        ROLE_KEYS.EMPLOYEE,
        ROLE_KEYS.RECRUITER,
        ROLE_KEYS.PAYROLL_MANAGER,
      ]) {
        expect({ role, grants: await grantsOf(role) }).toEqual({
          role,
          grants: ['development.read', 'development.submit'],
        });
      }
      expect(await privilegesOf(ROLE_KEYS.EMPLOYEE)).toEqual([
        'CREATE:SELF',
        'READ:SELF',
      ]);
    });

    it('is a no-op on the second and third run', async () => {
      const snapshot = async () =>
        prisma.rolePrivilege.findMany({
          where: { tenantId, entityKey: 'development' },
          select: { roleId: true, privilege: true, accessLevel: true },
          orderBy: [{ roleId: 'asc' }, { privilege: 'asc' }],
        });
      const first = await snapshot();
      await bootstrap.bootstrapTenantRbac(tenantId);
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await snapshot()).toEqual(first);
    });
  });

  /**
   * DP-MASTER WP-13.S2 on a REAL database: a tenant provisioned before announcements existed gets
   * them on re-bootstrap. HR holds read and manage, every other employee-facing role reads, the system
   * customizer holds nothing; the run is idempotent.
   */
  describe('existing tenant: announcements backfill', () => {
    let tenantId: string;
    const roleId = async (roleKey: string) =>
      (
        await prisma.role.findFirstOrThrow({
          where: { tenantId, key: roleKey },
          select: { id: true },
        })
      ).id;
    const grantsOf = async (roleKey: string) =>
      (
        await prisma.rolePermission.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            permission: { key: { startsWith: 'announcements.' } },
          },
          select: { permission: { select: { key: true } } },
        })
      )
        .map((r) => r.permission.key)
        .sort();

    beforeAll(async () => {
      tenantId = await createTenant('announcements');
      await bootstrap.bootstrapTenantRbac(tenantId);
      await prisma.rolePrivilege.deleteMany({
        where: { tenantId, entityKey: 'announcements' },
      });
      await prisma.rolePermission.deleteMany({
        where: {
          tenantId,
          permission: { key: { startsWith: 'announcements.' } },
        },
      });
      await prisma.permission.deleteMany({
        where: { tenantId, key: { startsWith: 'announcements.' } },
      });
    });

    it('gives each role exactly its announcement rights', async () => {
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await grantsOf(ROLE_KEYS.HR)).toEqual([
        'announcements.manage',
        'announcements.read',
      ]);
      for (const role of [
        ROLE_KEYS.EMPLOYEE,
        ROLE_KEYS.MANAGER,
        ROLE_KEYS.CEO,
        ROLE_KEYS.RECRUITER,
        ROLE_KEYS.PAYROLL_MANAGER,
      ]) {
        expect({ role, grants: await grantsOf(role) }).toEqual({
          role,
          grants: ['announcements.read'],
        });
      }
      expect(await grantsOf(ROLE_KEYS.SYSTEM_CUSTOMIZER)).toEqual([]);
    });

    it('is a no-op on the second and third run', async () => {
      const snapshot = async () =>
        prisma.rolePrivilege.findMany({
          where: { tenantId, entityKey: 'announcements' },
          select: { roleId: true, privilege: true, accessLevel: true },
          orderBy: [{ roleId: 'asc' }, { privilege: 'asc' }],
        });
      const first = await snapshot();
      await bootstrap.bootstrapTenantRbac(tenantId);
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await snapshot()).toEqual(first);
    });
  });

  /**
   * DP-MASTER WP-13.S3 on a REAL database: a tenant provisioned before policy acknowledgements existed
   * gets them on re-bootstrap. Every employee-facing role reads its own requests and acknowledges its
   * own; the system customizer holds nothing; the run is idempotent.
   */
  describe('existing tenant: policy acknowledgements backfill', () => {
    let tenantId: string;
    const roleId = async (roleKey: string) =>
      (
        await prisma.role.findFirstOrThrow({
          where: { tenantId, key: roleKey },
          select: { id: true },
        })
      ).id;
    const grantsOf = async (roleKey: string) =>
      (
        await prisma.rolePermission.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            permission: { key: { startsWith: 'policy-acknowledgements.' } },
          },
          select: { permission: { select: { key: true } } },
        })
      )
        .map((r) => r.permission.key)
        .sort();

    beforeAll(async () => {
      tenantId = await createTenant('policyack');
      await bootstrap.bootstrapTenantRbac(tenantId);
      await prisma.rolePrivilege.deleteMany({
        where: { tenantId, entityKey: 'policy-acknowledgements' },
      });
      await prisma.rolePermission.deleteMany({
        where: {
          tenantId,
          permission: { key: { startsWith: 'policy-acknowledgements.' } },
        },
      });
      await prisma.permission.deleteMany({
        where: { tenantId, key: { startsWith: 'policy-acknowledgements.' } },
      });
    });

    it('gives each role exactly its acknowledgement rights', async () => {
      await bootstrap.bootstrapTenantRbac(tenantId);
      for (const role of [
        ROLE_KEYS.HR,
        ROLE_KEYS.EMPLOYEE,
        ROLE_KEYS.MANAGER,
        ROLE_KEYS.CEO,
        ROLE_KEYS.RECRUITER,
        ROLE_KEYS.PAYROLL_MANAGER,
      ]) {
        expect({ role, grants: await grantsOf(role) }).toEqual({
          role,
          grants: [
            'policy-acknowledgements.acknowledge',
            'policy-acknowledgements.read',
          ],
        });
      }
      expect(await grantsOf(ROLE_KEYS.SYSTEM_CUSTOMIZER)).toEqual([]);
    });

    it('is a no-op on the second and third run', async () => {
      const snapshot = async () =>
        prisma.rolePrivilege.findMany({
          where: { tenantId, entityKey: 'policy-acknowledgements' },
          select: { roleId: true, privilege: true, accessLevel: true },
          orderBy: [{ roleId: 'asc' }, { privilege: 'asc' }],
        });
      const first = await snapshot();
      await bootstrap.bootstrapTenantRbac(tenantId);
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await snapshot()).toEqual(first);
    });
  });

  /**
   * DP-MASTER WP-13.S4 on a REAL database: a tenant provisioned before the service catalogue existed
   * gets it on re-bootstrap. HR holds read, request and manage, every other employee-facing role reads
   * and requests, the system customizer holds nothing; the run is idempotent.
   */
  describe('existing tenant: service catalogue backfill', () => {
    let tenantId: string;
    const roleId = async (roleKey: string) =>
      (
        await prisma.role.findFirstOrThrow({
          where: { tenantId, key: roleKey },
          select: { id: true },
        })
      ).id;
    const grantsOf = async (roleKey: string) =>
      (
        await prisma.rolePermission.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            permission: { key: { startsWith: 'service-catalog.' } },
          },
          select: { permission: { select: { key: true } } },
        })
      )
        .map((r) => r.permission.key)
        .sort();

    beforeAll(async () => {
      tenantId = await createTenant('svccat');
      await bootstrap.bootstrapTenantRbac(tenantId);
      await prisma.rolePrivilege.deleteMany({
        where: { tenantId, entityKey: 'service-catalog' },
      });
      await prisma.rolePermission.deleteMany({
        where: {
          tenantId,
          permission: { key: { startsWith: 'service-catalog.' } },
        },
      });
      await prisma.permission.deleteMany({
        where: { tenantId, key: { startsWith: 'service-catalog.' } },
      });
    });

    it('gives each role exactly its catalogue rights', async () => {
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await grantsOf(ROLE_KEYS.HR)).toEqual([
        'service-catalog.manage',
        'service-catalog.read',
        'service-catalog.request',
      ]);
      for (const role of [
        ROLE_KEYS.EMPLOYEE,
        ROLE_KEYS.MANAGER,
        ROLE_KEYS.CEO,
        ROLE_KEYS.RECRUITER,
        ROLE_KEYS.PAYROLL_MANAGER,
      ]) {
        expect({ role, grants: await grantsOf(role) }).toEqual({
          role,
          grants: ['service-catalog.read', 'service-catalog.request'],
        });
      }
      expect(await grantsOf(ROLE_KEYS.SYSTEM_CUSTOMIZER)).toEqual([]);
    });

    it('is a no-op on the second and third run', async () => {
      const snapshot = async () =>
        prisma.rolePrivilege.findMany({
          where: { tenantId, entityKey: 'service-catalog' },
          select: { roleId: true, privilege: true, accessLevel: true },
          orderBy: [{ roleId: 'asc' }, { privilege: 'asc' }],
        });
      const first = await snapshot();
      await bootstrap.bootstrapTenantRbac(tenantId);
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await snapshot()).toEqual(first);
    });
  });

  /**
   * DP-MASTER WP-13.S5 on a REAL database: a tenant provisioned before service cases existed gets them on
   * re-bootstrap. HR reads, responds, handles and manages; payroll reads, responds and handles; every
   * other employee-facing role reads and responds; the system customizer holds nothing; idempotent.
   */
  describe('existing tenant: service cases backfill', () => {
    let tenantId: string;
    const roleId = async (roleKey: string) =>
      (
        await prisma.role.findFirstOrThrow({
          where: { tenantId, key: roleKey },
          select: { id: true },
        })
      ).id;
    const grantsOf = async (roleKey: string) =>
      (
        await prisma.rolePermission.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            permission: { key: { startsWith: 'service-cases.' } },
          },
          select: { permission: { select: { key: true } } },
        })
      )
        .map((r) => r.permission.key)
        .sort();

    beforeAll(async () => {
      tenantId = await createTenant('svccases');
      await bootstrap.bootstrapTenantRbac(tenantId);
      await prisma.rolePrivilege.deleteMany({
        where: { tenantId, entityKey: 'service-cases' },
      });
      await prisma.rolePermission.deleteMany({
        where: {
          tenantId,
          permission: { key: { startsWith: 'service-cases.' } },
        },
      });
      await prisma.permission.deleteMany({
        where: { tenantId, key: { startsWith: 'service-cases.' } },
      });
    });

    it('gives each role exactly its case rights', async () => {
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await grantsOf(ROLE_KEYS.HR)).toEqual([
        'service-cases.handle',
        'service-cases.manage',
        'service-cases.read',
        'service-cases.respond',
      ]);
      expect(await grantsOf(ROLE_KEYS.PAYROLL_MANAGER)).toEqual([
        'service-cases.handle',
        'service-cases.read',
        'service-cases.respond',
      ]);
      for (const role of [
        ROLE_KEYS.EMPLOYEE,
        ROLE_KEYS.MANAGER,
        ROLE_KEYS.CEO,
        ROLE_KEYS.RECRUITER,
      ]) {
        expect({ role, grants: await grantsOf(role) }).toEqual({
          role,
          grants: ['service-cases.read', 'service-cases.respond'],
        });
      }
      expect(await grantsOf(ROLE_KEYS.SYSTEM_CUSTOMIZER)).toEqual([]);
    });

    it('is a no-op on the second and third run', async () => {
      const snapshot = async () =>
        prisma.rolePrivilege.findMany({
          where: { tenantId, entityKey: 'service-cases' },
          select: { roleId: true, privilege: true, accessLevel: true },
          orderBy: [{ roleId: 'asc' }, { privilege: 'asc' }],
        });
      const first = await snapshot();
      await bootstrap.bootstrapTenantRbac(tenantId);
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await snapshot()).toEqual(first);
    });
  });

  /**
   * DP-MASTER WP-13.S7 on a REAL database: a tenant provisioned before the knowledge base existed gets
   * them on re-bootstrap. HR holds read and manage, every other employee-facing role reads, the system
   * customizer holds nothing; the run is idempotent.
   */
  describe('existing tenant: knowledge backfill', () => {
    let tenantId: string;
    const roleId = async (roleKey: string) =>
      (
        await prisma.role.findFirstOrThrow({
          where: { tenantId, key: roleKey },
          select: { id: true },
        })
      ).id;
    const grantsOf = async (roleKey: string) =>
      (
        await prisma.rolePermission.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            permission: { key: { startsWith: 'knowledge.' } },
          },
          select: { permission: { select: { key: true } } },
        })
      )
        .map((r) => r.permission.key)
        .sort();

    beforeAll(async () => {
      tenantId = await createTenant('knowledge');
      await bootstrap.bootstrapTenantRbac(tenantId);
      await prisma.rolePrivilege.deleteMany({
        where: { tenantId, entityKey: 'knowledge' },
      });
      await prisma.rolePermission.deleteMany({
        where: {
          tenantId,
          permission: { key: { startsWith: 'knowledge.' } },
        },
      });
      await prisma.permission.deleteMany({
        where: { tenantId, key: { startsWith: 'knowledge.' } },
      });
    });

    it('gives each role exactly its knowledge rights', async () => {
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await grantsOf(ROLE_KEYS.HR)).toEqual([
        'knowledge.manage',
        'knowledge.read',
      ]);
      for (const role of [
        ROLE_KEYS.EMPLOYEE,
        ROLE_KEYS.MANAGER,
        ROLE_KEYS.CEO,
        ROLE_KEYS.RECRUITER,
        ROLE_KEYS.PAYROLL_MANAGER,
      ]) {
        expect({ role, grants: await grantsOf(role) }).toEqual({
          role,
          grants: ['knowledge.read'],
        });
      }
      expect(await grantsOf(ROLE_KEYS.SYSTEM_CUSTOMIZER)).toEqual([]);
    });

    it('is a no-op on the second and third run', async () => {
      const snapshot = async () =>
        prisma.rolePrivilege.findMany({
          where: { tenantId, entityKey: 'knowledge' },
          select: { roleId: true, privilege: true, accessLevel: true },
          orderBy: [{ roleId: 'asc' }, { privilege: 'asc' }],
        });
      const first = await snapshot();
      await bootstrap.bootstrapTenantRbac(tenantId);
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await snapshot()).toEqual(first);
    });
  });

  /**
   * DP-MASTER WP-13.S8 on a REAL database: a tenant provisioned before surveys existed gets them on
   * re-bootstrap. HR holds read, respond, manage and results, every other employee-facing role reads and responds, the system
   * customizer holds nothing; the run is idempotent.
   */
  describe('existing tenant: surveys backfill', () => {
    let tenantId: string;
    const roleId = async (roleKey: string) =>
      (
        await prisma.role.findFirstOrThrow({
          where: { tenantId, key: roleKey },
          select: { id: true },
        })
      ).id;
    const grantsOf = async (roleKey: string) =>
      (
        await prisma.rolePermission.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            permission: { key: { startsWith: 'surveys.' } },
          },
          select: { permission: { select: { key: true } } },
        })
      )
        .map((r) => r.permission.key)
        .sort();

    beforeAll(async () => {
      tenantId = await createTenant('surveys');
      await bootstrap.bootstrapTenantRbac(tenantId);
      await prisma.rolePrivilege.deleteMany({
        where: { tenantId, entityKey: 'surveys' },
      });
      await prisma.rolePermission.deleteMany({
        where: {
          tenantId,
          permission: { key: { startsWith: 'surveys.' } },
        },
      });
      await prisma.permission.deleteMany({
        where: { tenantId, key: { startsWith: 'surveys.' } },
      });
    });

    it('gives each role exactly its surveys rights', async () => {
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await grantsOf(ROLE_KEYS.HR)).toEqual([
        'surveys.manage',
        'surveys.read',
        'surveys.respond',
        'surveys.results',
      ]);
      for (const role of [
        ROLE_KEYS.EMPLOYEE,
        ROLE_KEYS.MANAGER,
        ROLE_KEYS.CEO,
        ROLE_KEYS.RECRUITER,
        ROLE_KEYS.PAYROLL_MANAGER,
      ]) {
        expect({ role, grants: await grantsOf(role) }).toEqual({
          role,
          grants: ['surveys.read', 'surveys.respond'],
        });
      }
      expect(await grantsOf(ROLE_KEYS.SYSTEM_CUSTOMIZER)).toEqual([]);
    });

    it('is a no-op on the second and third run', async () => {
      const snapshot = async () =>
        prisma.rolePrivilege.findMany({
          where: { tenantId, entityKey: 'surveys' },
          select: { roleId: true, privilege: true, accessLevel: true },
          orderBy: [{ roleId: 'asc' }, { privilege: 'asc' }],
        });
      const first = await snapshot();
      await bootstrap.bootstrapTenantRbac(tenantId);
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await snapshot()).toEqual(first);
    });
  });

  /**
   * DP-MASTER WP-07.S1 on a REAL database: a tenant provisioned before hiring requisitions existed
   * gets them on re-bootstrap. HR holds all four rights, a manager reads, raises and approves, the CEO
   * reads and approves, a recruiter reads and raises its own, everyone else holds none; the run is
   * idempotent.
   */
  describe('existing tenant: hiring requisitions backfill', () => {
    let tenantId: string;
    const roleId = async (roleKey: string) =>
      (
        await prisma.role.findFirstOrThrow({
          where: { tenantId, key: roleKey },
          select: { id: true },
        })
      ).id;
    const privilegesOf = async (roleKey: string) =>
      (
        await prisma.rolePrivilege.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            entityKey: 'requisitions',
          },
          select: { privilege: true, accessLevel: true },
        })
      )
        .filter((r) => r.accessLevel !== 'NONE')
        .map((r) => `${r.privilege}:${r.accessLevel}`)
        .sort();
    const grantsOf = async (roleKey: string) =>
      (
        await prisma.rolePermission.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            permission: { key: { startsWith: 'recruitment.requisition.' } },
          },
          select: { permission: { select: { key: true } } },
        })
      )
        .map((r) => r.permission.key)
        .sort();

    beforeAll(async () => {
      tenantId = await createTenant('requisitions');
      await bootstrap.bootstrapTenantRbac(tenantId);
      await prisma.rolePrivilege.deleteMany({
        where: { tenantId, entityKey: 'requisitions' },
      });
      await prisma.rolePermission.deleteMany({
        where: {
          tenantId,
          permission: { key: { startsWith: 'recruitment.requisition.' } },
        },
      });
      await prisma.permission.deleteMany({
        where: { tenantId, key: { startsWith: 'recruitment.requisition.' } },
      });
    });

    it('gives each role exactly its requisition rights', async () => {
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await grantsOf(ROLE_KEYS.HR)).toEqual([
        'recruitment.requisition.approve',
        'recruitment.requisition.create',
        'recruitment.requisition.manage',
        'recruitment.requisition.read',
      ]);
      expect(await grantsOf(ROLE_KEYS.MANAGER)).toEqual([
        'recruitment.requisition.approve',
        'recruitment.requisition.create',
        'recruitment.requisition.read',
      ]);
      expect(await grantsOf(ROLE_KEYS.CEO)).toEqual([
        'recruitment.requisition.approve',
        'recruitment.requisition.read',
      ]);
      expect(await grantsOf(ROLE_KEYS.RECRUITER)).toEqual([
        'recruitment.requisition.create',
        'recruitment.requisition.read',
      ]);
      for (const role of [ROLE_KEYS.EMPLOYEE, ROLE_KEYS.PAYROLL_MANAGER]) {
        expect({ role, grants: await grantsOf(role) }).toEqual({
          role,
          grants: [],
        });
      }
      expect(await privilegesOf(ROLE_KEYS.HR)).toEqual([
        'APPROVE:ORGANIZATION',
        'CREATE:ORGANIZATION',
        'MANAGE:ORGANIZATION',
        'READ:ORGANIZATION',
      ]);
      expect(await privilegesOf(ROLE_KEYS.EMPLOYEE)).toEqual([]);
    });

    it('is a no-op on the second and third run', async () => {
      const snapshot = async () =>
        prisma.rolePrivilege.findMany({
          where: { tenantId, entityKey: 'requisitions' },
          select: { roleId: true, privilege: true, accessLevel: true },
          orderBy: [{ roleId: 'asc' }, { privilege: 'asc' }],
        });
      const first = await snapshot();
      await bootstrap.bootstrapTenantRbac(tenantId);
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await snapshot()).toEqual(first);
    });
  });

  /**
   * DP-MASTER WP-11.S4 on a REAL database: a tenant provisioned before the competency framework
   * existed gets it on re-bootstrap. Every role reads it (and its own gap); only HR and the
   * administrators manage it; the run is idempotent.
   */
  describe('existing tenant: competencies backfill', () => {
    let tenantId: string;
    const roleId = async (roleKey: string) =>
      (
        await prisma.role.findFirstOrThrow({
          where: { tenantId, key: roleKey },
          select: { id: true },
        })
      ).id;
    const privilegesOf = async (roleKey: string) =>
      (
        await prisma.rolePrivilege.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            entityKey: 'competencies',
          },
          select: { privilege: true, accessLevel: true },
        })
      )
        .filter((r) => r.accessLevel !== 'NONE')
        .map((r) => `${r.privilege}:${r.accessLevel}`)
        .sort();
    const grantsOf = async (roleKey: string) =>
      (
        await prisma.rolePermission.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            permission: { key: { startsWith: 'competencies.' } },
          },
          select: { permission: { select: { key: true } } },
        })
      )
        .map((r) => r.permission.key)
        .sort();

    beforeAll(async () => {
      tenantId = await createTenant('competencies');
      await bootstrap.bootstrapTenantRbac(tenantId);
      await prisma.rolePrivilege.deleteMany({
        where: { tenantId, entityKey: 'competencies' },
      });
      await prisma.rolePermission.deleteMany({
        where: {
          tenantId,
          permission: { key: { startsWith: 'competencies.' } },
        },
      });
      await prisma.permission.deleteMany({
        where: { tenantId, key: { startsWith: 'competencies.' } },
      });
    });

    it('gives every role read, and only HR the management', async () => {
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await grantsOf(ROLE_KEYS.HR)).toEqual([
        'competencies.manage',
        'competencies.read',
      ]);
      expect(await privilegesOf(ROLE_KEYS.HR)).toEqual([
        'MANAGE:ORGANIZATION',
        'READ:ORGANIZATION',
      ]);
      for (const role of [
        ROLE_KEYS.MANAGER,
        ROLE_KEYS.CEO,
        ROLE_KEYS.EMPLOYEE,
        ROLE_KEYS.RECRUITER,
        ROLE_KEYS.PAYROLL_MANAGER,
      ]) {
        expect({ role, grants: await grantsOf(role) }).toEqual({
          role,
          grants: ['competencies.read'],
        });
      }
      expect(await privilegesOf(ROLE_KEYS.EMPLOYEE)).toEqual(['READ:SELF']);
    });

    it('is a no-op on the second and third run', async () => {
      const snapshot = async () =>
        prisma.rolePrivilege.findMany({
          where: { tenantId, entityKey: 'competencies' },
          select: { roleId: true, privilege: true, accessLevel: true },
          orderBy: [{ roleId: 'asc' }, { privilege: 'asc' }],
        });
      const first = await snapshot();
      await bootstrap.bootstrapTenantRbac(tenantId);
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await snapshot()).toEqual(first);
    });
  });

  /**
   * DP-MASTER WP-31.S1 / S2 on a REAL database: a tenant provisioned before KPI definitions
   * existed gets them on re-bootstrap. Every role reads the published ones; only HR and the
   * administrators manage and assign them; the run is idempotent.
   */
  describe('existing tenant: KPI definitions and assignment backfill', () => {
    let tenantId: string;
    const roleId = async (roleKey: string) =>
      (
        await prisma.role.findFirstOrThrow({
          where: { tenantId, key: roleKey },
          select: { id: true },
        })
      ).id;
    const privilegesOf = async (roleKey: string) =>
      (
        await prisma.rolePrivilege.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            entityKey: 'kpi-definitions',
          },
          select: { privilege: true, accessLevel: true },
        })
      )
        .filter((r) => r.accessLevel !== 'NONE')
        .map((r) => `${r.privilege}:${r.accessLevel}`)
        .sort();
    const grantsOf = async (roleKey: string) =>
      (
        await prisma.rolePermission.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            permission: { key: { startsWith: 'kpi.' } },
          },
          select: { permission: { select: { key: true } } },
        })
      )
        .map((r) => r.permission.key)
        .sort();

    beforeAll(async () => {
      tenantId = await createTenant('kpi');
      await bootstrap.bootstrapTenantRbac(tenantId);
      await prisma.rolePrivilege.deleteMany({
        where: { tenantId, entityKey: 'kpi-definitions' },
      });
      await prisma.rolePermission.deleteMany({
        where: {
          tenantId,
          permission: { key: { startsWith: 'kpi.' } },
        },
      });
      await prisma.permission.deleteMany({
        where: { tenantId, key: { startsWith: 'kpi.' } },
      });
    });

    it('gives every role read, and only HR the management', async () => {
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await grantsOf(ROLE_KEYS.HR)).toEqual([
        'kpi.assign',
        'kpi.manage',
        'kpi.read',
      ]);
      expect(await privilegesOf(ROLE_KEYS.HR)).toEqual([
        'ASSIGN:ORGANIZATION',
        'MANAGE:ORGANIZATION',
        'READ:ORGANIZATION',
      ]);
      for (const role of [
        ROLE_KEYS.MANAGER,
        ROLE_KEYS.CEO,
        ROLE_KEYS.EMPLOYEE,
        ROLE_KEYS.RECRUITER,
        ROLE_KEYS.PAYROLL_MANAGER,
      ]) {
        expect({ role, grants: await grantsOf(role) }).toEqual({
          role,
          grants: ['kpi.read'],
        });
      }
      expect(await privilegesOf(ROLE_KEYS.EMPLOYEE)).toEqual(['READ:SELF']);
    });

    it('is a no-op on the second and third run', async () => {
      const snapshot = async () =>
        prisma.rolePrivilege.findMany({
          where: { tenantId, entityKey: 'kpi-definitions' },
          select: { roleId: true, privilege: true, accessLevel: true },
          orderBy: [{ roleId: 'asc' }, { privilege: 'asc' }],
        });
      const first = await snapshot();
      await bootstrap.bootstrapTenantRbac(tenantId);
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await snapshot()).toEqual(first);
    });
  });

  /**
   * DP-MASTER WP-14.S1 on a REAL database: a tenant provisioned before the equipment
   * register had its own keys has no `work-assets` or `work-asset-costs` rows. Re-running
   * bootstrap gives HR and managers the register, HR (and the CEO, read only) the cost
   * view, and every other role only the right to see what it holds.
   */
  describe('existing tenant: access-requests backfill', () => {
    let tenantId: string;
    const grantsOf = async (roleKey: string) =>
      (
        await prisma.rolePermission.findMany({
          where: {
            tenantId,
            role: { tenantId, key: roleKey },
            permission: { key: { startsWith: 'access-requests.' } },
          },
          select: { permission: { select: { key: true } } },
        })
      )
        .map((r) => r.permission.key)
        .sort();
    const privilegesOf = async (roleKey: string) =>
      (
        await prisma.rolePrivilege.findMany({
          where: {
            tenantId,
            role: { tenantId, key: roleKey },
            entityKey: 'access-requests',
          },
          select: { privilege: true, accessLevel: true },
        })
      )
        .filter((r) => r.accessLevel !== 'NONE')
        .map((r) => `${r.privilege}:${r.accessLevel}`)
        .sort();

    beforeAll(async () => {
      tenantId = await createTenant('access-requests');
      await bootstrap.bootstrapTenantRbac(tenantId);
      // A tenant from before access requests existed: nothing of either kind.
      await prisma.rolePrivilege.deleteMany({
        where: { tenantId, entityKey: 'access-requests' },
      });
      await prisma.rolePermission.deleteMany({
        where: {
          tenantId,
          permission: { key: { startsWith: 'access-requests.' } },
        },
      });
      await prisma.permission.deleteMany({
        where: { tenantId, key: { startsWith: 'access-requests.' } },
      });
    });

    it('starts with no access-request definitions for the tenant', async () => {
      expect(
        await prisma.permission.count({
          where: { tenantId, key: { startsWith: 'access-requests.' } },
        }),
      ).toBe(0);
    });

    it('gives everyone the right to take part and HR the catalogue, once and idempotently', async () => {
      await bootstrap.bootstrapTenantRbac(tenantId);
      await bootstrap.bootstrapTenantRbac(tenantId);
      const participation = [
        'access-requests.approve',
        'access-requests.provision',
        'access-requests.read',
        'access-requests.request',
      ];
      expect(await grantsOf(ROLE_KEYS.EMPLOYEE)).toEqual(participation);
      expect(await grantsOf(ROLE_KEYS.MANAGER)).toEqual(participation);
      expect(await grantsOf(ROLE_KEYS.CEO)).toEqual(participation);
      expect(await grantsOf(ROLE_KEYS.HR)).toEqual(
        [
          ...participation.slice(0, 3),
          'access-requests.manage',
          'access-requests.request',
        ].sort(),
      );
      expect(await privilegesOf(ROLE_KEYS.EMPLOYEE)).toEqual([
        'APPROVE:SELF',
        'ASSIGN:SELF',
        'CREATE:SELF',
        'READ:SELF',
      ]);
      expect(await privilegesOf(ROLE_KEYS.HR)).toEqual([
        'APPROVE:ORGANIZATION',
        'ASSIGN:ORGANIZATION',
        'CREATE:ORGANIZATION',
        'MANAGE:ORGANIZATION',
        'READ:ORGANIZATION',
      ]);
      expect(await privilegesOf(ROLE_KEYS.CEO)).toContain('READ:TENANT');
      expect(await privilegesOf(ROLE_KEYS.MANAGER)).toContain(
        'READ:PARENT_CHILD_BUSINESS_UNIT',
      );
    });
  });

  describe('existing tenant: clearance backfill', () => {
    let tenantId: string;
    const grantsOf = async (roleKey: string) =>
      (
        await prisma.rolePermission.findMany({
          where: {
            tenantId,
            role: { tenantId, key: roleKey },
            permission: { key: { startsWith: 'clearance.' } },
          },
          select: { permission: { select: { key: true } } },
        })
      )
        .map((r) => r.permission.key)
        .sort();

    beforeAll(async () => {
      tenantId = await createTenant('clearance');
      await bootstrap.bootstrapTenantRbac(tenantId);
      await prisma.rolePrivilege.deleteMany({
        where: { tenantId, entityKey: 'clearance' },
      });
      await prisma.rolePermission.deleteMany({
        where: { tenantId, permission: { key: { startsWith: 'clearance.' } } },
      });
      await prisma.permission.deleteMany({
        where: { tenantId, key: { startsWith: 'clearance.' } },
      });
    });

    it('gives HR the whole of clearance and everyone else only the right to see it, idempotently', async () => {
      await bootstrap.bootstrapTenantRbac(tenantId);
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await grantsOf(ROLE_KEYS.HR)).toEqual([
        'clearance.manage',
        'clearance.read',
        'clearance.waive',
      ]);
      expect(await grantsOf(ROLE_KEYS.EMPLOYEE)).toEqual(['clearance.read']);
      expect(await grantsOf(ROLE_KEYS.MANAGER)).toEqual(['clearance.read']);
    });
  });

  describe('existing tenant: work-assets backfill', () => {
    let tenantId: string;
    const entities = ['work-assets', 'work-asset-costs'];

    const roleId = async (roleKey: string) =>
      (
        await prisma.role.findFirstOrThrow({
          where: { tenantId, key: roleKey },
          select: { id: true },
        })
      ).id;
    const privilegesOf = async (roleKey: string, entityKey: string) =>
      (
        await prisma.rolePrivilege.findMany({
          where: { tenantId, roleId: await roleId(roleKey), entityKey },
          select: { privilege: true, accessLevel: true },
        })
      )
        .filter((r) => r.accessLevel !== 'NONE')
        .map((r) => `${r.privilege}:${r.accessLevel}`)
        .sort();
    const grantsOf = async (roleKey: string) =>
      (
        await prisma.rolePermission.findMany({
          where: {
            tenantId,
            roleId: await roleId(roleKey),
            OR: [
              { permission: { key: { startsWith: 'work-assets.' } } },
              { permission: { key: { startsWith: 'work-asset-costs.' } } },
            ],
          },
          select: { permission: { select: { key: true } } },
        })
      )
        .map((r) => r.permission.key)
        .sort();

    beforeAll(async () => {
      tenantId = await createTenant('work-assets');
      await bootstrap.bootstrapTenantRbac(tenantId);
      // A tenant from before the register had its own keys: no rows of either kind.
      await prisma.rolePrivilege.deleteMany({
        where: { tenantId, entityKey: { in: entities } },
      });
      for (const prefix of ['work-assets.', 'work-asset-costs.']) {
        await prisma.rolePermission.deleteMany({
          where: { tenantId, permission: { key: { startsWith: prefix } } },
        });
        await prisma.permission.deleteMany({
          where: { tenantId, key: { startsWith: prefix } },
        });
      }
    });

    it('starts with no register definitions for the tenant', async () => {
      expect(
        await prisma.permission.count({
          where: { tenantId, key: { startsWith: 'work-asset' } },
        }),
      ).toBe(0);
    });

    it('keeps the register with HR and managers and the cost view with HR and the CEO', async () => {
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await grantsOf(ROLE_KEYS.HR)).toEqual([
        'work-asset-costs.read',
        'work-asset-costs.write',
        'work-assets.acknowledge',
        'work-assets.assign',
        'work-assets.manage',
        'work-assets.read',
      ]);
      expect(await grantsOf(ROLE_KEYS.MANAGER)).toEqual([
        'work-assets.acknowledge',
        'work-assets.assign',
        'work-assets.manage',
        'work-assets.read',
      ]);
      expect(await grantsOf(ROLE_KEYS.CEO)).toEqual([
        'work-asset-costs.read',
        'work-assets.acknowledge',
        'work-assets.read',
      ]);
      for (const role of [
        ROLE_KEYS.EMPLOYEE,
        ROLE_KEYS.RECRUITER,
        ROLE_KEYS.PAYROLL_MANAGER,
      ]) {
        expect({ role, grants: await grantsOf(role) }).toEqual({
          role,
          grants: ['work-assets.acknowledge', 'work-assets.read'],
        });
      }
      expect(await privilegesOf(ROLE_KEYS.EMPLOYEE, 'work-assets')).toEqual([
        'READ:SELF',
        'WRITE:SELF',
      ]);
      expect(await privilegesOf(ROLE_KEYS.MANAGER, 'work-assets')).toEqual([
        'ASSIGN:PARENT_CHILD_BUSINESS_UNIT',
        'MANAGE:PARENT_CHILD_BUSINESS_UNIT',
        'READ:PARENT_CHILD_BUSINESS_UNIT',
        'WRITE:SELF',
      ]);
      expect(await privilegesOf(ROLE_KEYS.MANAGER, 'work-asset-costs')).toEqual(
        [],
      );
      expect(await privilegesOf(ROLE_KEYS.HR, 'work-asset-costs')).toEqual([
        'READ:ORGANIZATION',
        'WRITE:ORGANIZATION',
      ]);
    });

    it('is a no-op on the second and third run', async () => {
      const snapshot = async () =>
        prisma.rolePrivilege.findMany({
          where: { tenantId, entityKey: { in: entities } },
          select: {
            roleId: true,
            entityKey: true,
            privilege: true,
            accessLevel: true,
          },
          orderBy: [
            { roleId: 'asc' },
            { entityKey: 'asc' },
            { privilege: 'asc' },
          ],
        });
      const first = await snapshot();
      await bootstrap.bootstrapTenantRbac(tenantId);
      await bootstrap.bootstrapTenantRbac(tenantId);
      expect(await snapshot()).toEqual(first);
    });
  });

  describe('role separation', () => {
    let tenantId: string;

    beforeAll(async () => {
      tenantId = await createTenant('roles');
      await bootstrap.bootstrapTenantRbac(tenantId);
    });

    it('denies a normal employee integration management', async () => {
      const employeeRole = await prisma.role.findFirstOrThrow({
        where: { tenantId, key: ROLE_KEYS.EMPLOYEE },
        select: { id: true },
      });

      const misc = await prisma.roleMiscPermission.findFirst({
        where: {
          tenantId,
          roleId: employeeRole.id,
          permissionKey: MISC_KEY,
          enabled: true,
        },
      });
      expect(misc).toBeNull();

      const granted = await prisma.rolePermission.findMany({
        where: {
          tenantId,
          roleId: employeeRole.id,
          permission: { key: { in: FOUNDATION_KEYS } },
        },
        select: { permission: { select: { key: true } } },
      });

      const manageKeys = granted
        .map((row) => row.permission.key)
        .filter((key) => key.endsWith('.manage'));
      expect(manageKeys).toEqual([]);
    });

    it('gives elevated administrators the misc integrations.manage permission', async () => {
      const adminRole = await prisma.role.findFirstOrThrow({
        where: { tenantId, key: ROLE_KEYS.GLOBAL_ADMIN },
        select: { id: true },
      });

      const misc = await prisma.roleMiscPermission.findFirst({
        where: {
          tenantId,
          roleId: adminRole.id,
          permissionKey: MISC_KEY,
          enabled: true,
        },
      });
      expect(misc).not.toBeNull();
    });
  });
});
