import { ROLE_KEYS } from './rbac-matrix';
import { roleCanReach } from '../testing/provisioned-role-user';
import { ProjectLifecycleController } from '../../modules/work-items/project-lifecycle.controller';
import { ProjectTemplatesController } from '../../modules/work-items/project-templates.controller';

/*
 * WP-06.S4. Templates, the WBS and closure add no permission key: they reuse
 * projects.* and work-items.*. Evaluated through the guard's own decision
 * function against what provisioning really grants each system role, so a change
 * to who holds projects.update shows up here instead of in a browser.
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

  it.each([ROLE_KEYS.GLOBAL_ADMIN, ROLE_KEYS.SYSTEM_ADMIN])(
    '%s manages templates and closure',
    (role) => {
      for (const [controller, handler] of MANAGES) {
        expect(roleCanReach(role, controller, handler)).toBe(true);
      }
    },
  );

  // Managing is projects.update/create, which only the admin roles hold today.
  it.each([ROLE_KEYS.CEO, ROLE_KEYS.HR, ROLE_KEYS.EMPLOYEE])(
    '%s cannot close a project or apply a template',
    (role) => {
      for (const [controller, handler] of MANAGES) {
        expect(roleCanReach(role, controller, handler)).toBe(false);
      }
    },
  );
});
