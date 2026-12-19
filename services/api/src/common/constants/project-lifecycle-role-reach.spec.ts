import { Reflector } from '@nestjs/core';
import { SecurityAccessLevel } from '@prisma/client';
import {
  ROLE_KEYS,
  SYSTEM_ROLE_MISC_PERMISSIONS,
  SYSTEM_ROLE_PRIVILEGES,
} from './rbac-matrix';
import { roleCanReach } from '../testing/provisioned-role-user';
import {
  REQUIRED_PERMISSIONS_KEY,
  REQUIRED_RBAC_PERMISSIONS_KEY,
  type RequiredRbacPermission,
} from '../decorators/require-permissions.decorator';
import { satisfiesPermissionRequirement } from '../security/permission-evaluation';
import { ProjectLifecycleController } from '../../modules/work-items/project-lifecycle.controller';
import { ProjectTemplatesController } from '../../modules/work-items/project-templates.controller';

/*
 * WP-06.S4. Reading templates, the WBS and closure reuses projects.* and work-items.*;
 * managing them needs project-lifecycle.create (create a template) or
 * project-lifecycle.update (edit one, apply one, closure) - ITEM-0254. Evaluated
 * through the guard's own decision function against what provisioning really grants
 * each system role, so a change to who holds either shows up here instead of in a
 * browser.
 */
const READS = [
  [ProjectTemplatesController, 'list'],
  [ProjectTemplatesController, 'findOne'],
  [ProjectLifecycleController, 'wbs'],
  [ProjectLifecycleController, 'closure'],
] as const;
const CREATES = [[ProjectTemplatesController, 'create']] as const;
const UPDATES = [
  [ProjectTemplatesController, 'update'],
  [ProjectLifecycleController, 'apply'],
  [ProjectLifecycleController, 'start'],
  [ProjectLifecycleController, 'close'],
  [ProjectLifecycleController, 'reopen'],
] as const;
const MANAGES = [...CREATES, ...UPDATES] as const;

/** A custom role holding exactly these legacy keys and matrix rows. */
function customRoleReaches(
  held: Array<[string, string, SecurityAccessLevel]>,
  keys: string[],
  controller: { prototype: object },
  handler: string,
): boolean {
  const reflector = new Reflector();
  const fn = (controller.prototype as Record<string, () => void>)[handler];
  return satisfiesPermissionRequirement(
    {
      roleKeys: ['custom'],
      permissionKeys: keys,
      rolePrivileges: held.map(([entityKey, privilege, accessLevel]) => ({
        entityKey,
        privilege,
        accessLevel,
        roleId: 'custom',
      })) as never,
    },
    {
      legacyKeys: reflector.get<string[]>(REQUIRED_PERMISSIONS_KEY, fn) ?? [],
      rbac:
        reflector.get<RequiredRbacPermission[]>(
          REQUIRED_RBAC_PERMISSIONS_KEY,
          fn,
        ) ?? [],
    },
  );
}

describe('project lifecycle role reach', () => {
  it.each([
    ROLE_KEYS.GLOBAL_ADMIN,
    ROLE_KEYS.SYSTEM_ADMIN,
    ROLE_KEYS.CEO,
    ROLE_KEYS.MANAGER,
    ROLE_KEYS.EMPLOYEE,
  ])('%s reads the WBS and templates', (role) => {
    for (const [controller, handler] of READS) {
      expect(roleCanReach(role, controller, handler)).toBe(true);
    }
  });

  it.each([ROLE_KEYS.GLOBAL_ADMIN, ROLE_KEYS.SYSTEM_ADMIN, ROLE_KEYS.MANAGER])(
    '%s reaches the lifecycle routes (the manager only for its own projects, in the service)',
    (role) => {
      for (const [controller, handler] of MANAGES) {
        expect(roleCanReach(role, controller, handler)).toBe(true);
      }
    },
  );

  // ITEM-0254 (ADR-0034): project-lifecycle.create/update are held by the administrators
  // and, project-scoped, the manager. HR holds none by default.
  it.each([
    ROLE_KEYS.CEO,
    ROLE_KEYS.HR,
    ROLE_KEYS.EMPLOYEE,
    ROLE_KEYS.RECRUITER,
    ROLE_KEYS.PAYROLL_MANAGER,
    ROLE_KEYS.SYSTEM_CUSTOMIZER,
  ])('%s cannot close a project or apply or edit a template', (role) => {
    for (const [controller, handler] of MANAGES) {
      expect({
        handler,
        reaches: roleCanReach(role, controller, handler),
      }).toEqual({ handler, reaches: false });
    }
  });

  it('holds the manager below tenant level so the service narrows it', () => {
    for (const key of ['project-lifecycle:CREATE', 'project-lifecycle:WRITE']) {
      expect(SYSTEM_ROLE_PRIVILEGES[ROLE_KEYS.MANAGER][key]).toBe(
        SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
      );
      for (const role of [ROLE_KEYS.GLOBAL_ADMIN, ROLE_KEYS.SYSTEM_ADMIN]) {
        expect(SYSTEM_ROLE_PRIVILEGES[role][key]).toBe(
          SecurityAccessLevel.TENANT,
        );
      }
    }
    // MANAGE is no longer used by this entity: no non-administrator holds it (the
    // administrators receive every privilege of every entity by construction).
    const administrators: string[] = [
      ROLE_KEYS.GLOBAL_ADMIN,
      ROLE_KEYS.SYSTEM_ADMIN,
    ];
    for (const role of Object.values(ROLE_KEYS).filter(
      (key) => !administrators.includes(key),
    )) {
      expect(
        SYSTEM_ROLE_PRIVILEGES[role]?.['project-lifecycle:MANAGE'] ?? 'NONE',
      ).toBe('NONE');
    }
  });

  it('a create-only custom role creates a template but cannot edit, apply or close', () => {
    const held: Array<[string, string, SecurityAccessLevel]> = [
      [
        'project-lifecycle',
        'CREATE',
        SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
      ],
    ];
    const keys = ['project-lifecycle.create', 'work-items.write'];
    for (const [c, h] of CREATES)
      expect(customRoleReaches(held, keys, c, h)).toBe(true);
    for (const [c, h] of UPDATES)
      expect(customRoleReaches(held, keys, c, h)).toBe(false);
  });

  it('an update-only custom role runs the lifecycle but cannot create a template', () => {
    const held: Array<[string, string, SecurityAccessLevel]> = [
      [
        'project-lifecycle',
        'WRITE',
        SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
      ],
    ];
    const keys = ['project-lifecycle.update', 'work-items.write'];
    for (const [c, h] of UPDATES)
      expect(customRoleReaches(held, keys, c, h)).toBe(true);
    for (const [c, h] of CREATES)
      expect(customRoleReaches(held, keys, c, h)).toBe(false);
  });

  it('a role holding the key without the matrix row (or the reverse) reaches nothing', () => {
    const [c, h] = UPDATES[0];
    expect(customRoleReaches([], ['project-lifecycle.update'], c, h)).toBe(
      false,
    );
    expect(
      customRoleReaches(
        [['project-lifecycle', 'WRITE', SecurityAccessLevel.TENANT]],
        [],
        c,
        h,
      ),
    ).toBe(false);
  });

  it('gives the administrators the work keys that apply-template and closure demand', () => {
    expect(SYSTEM_ROLE_MISC_PERMISSIONS[ROLE_KEYS.SYSTEM_ADMIN]).toEqual(
      expect.arrayContaining(['work-items.read', 'work-items.write']),
    );
  });
});
