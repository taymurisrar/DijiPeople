import { SecurityAccessLevel } from '@prisma/client';
import {
  ROLE_KEYS,
  SYSTEM_ROLE_MISC_PERMISSIONS,
  SYSTEM_ROLE_PRIVILEGES,
} from './rbac-matrix';
import { roleCanReach } from '../testing/provisioned-role-user';
import { ProjectLifecycleController } from '../../modules/work-items/project-lifecycle.controller';
import { ProjectTemplatesController } from '../../modules/work-items/project-templates.controller';

/*
 * WP-06.S4. Reading templates, the WBS and closure reuses projects.* and work-items.*;
 * managing them needs project-lifecycle.manage (ITEM-0254). Evaluated through the guard's own decision
 * function against what provisioning really grants each system role, so a change
 * to who holds project-lifecycle.manage shows up here instead of in a browser.
 */
const READS = [
  [ProjectTemplatesController, 'list'],
  [ProjectTemplatesController, 'findOne'],
  [ProjectLifecycleController, 'wbs'],
  [ProjectLifecycleController, 'closure'],
] as const;
const MANAGES = [
  [ProjectTemplatesController, 'create'],
  [ProjectTemplatesController, 'update'],
  [ProjectLifecycleController, 'apply'],
  [ProjectLifecycleController, 'start'],
  [ProjectLifecycleController, 'close'],
  [ProjectLifecycleController, 'reopen'],
] as const;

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

  // ITEM-0254 (ADR-0034): project-lifecycle.manage is held by the administrators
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
    expect(
      SYSTEM_ROLE_PRIVILEGES[ROLE_KEYS.MANAGER]['project-lifecycle:MANAGE'],
    ).toBe(SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT);
    for (const role of [ROLE_KEYS.GLOBAL_ADMIN, ROLE_KEYS.SYSTEM_ADMIN]) {
      expect(SYSTEM_ROLE_PRIVILEGES[role]['project-lifecycle:MANAGE']).toBe(
        SecurityAccessLevel.TENANT,
      );
    }
  });

  it('gives the administrators the work keys that apply-template and closure demand', () => {
    expect(SYSTEM_ROLE_MISC_PERMISSIONS[ROLE_KEYS.SYSTEM_ADMIN]).toEqual(
      expect.arrayContaining(['work-items.read', 'work-items.write']),
    );
  });
});
