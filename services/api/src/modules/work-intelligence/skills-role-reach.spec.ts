import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import { EmployeeSkillsController } from './employee-skills.controller';
import { SkillRequirementsController } from './skill-requirements.controller';
import { SkillsController } from './skills.controller';

/*
 * DP-MASTER WP-12.S1. Who reaches the skill catalogue, proven on the nine shipped system
 * roles through the guard's own decision function. Reading the catalogue is open to
 * every signed-in role; defining, archiving, scaling and mapping is HR and the
 * administrators. The new expire route sits with the other employee-skill writes.
 */
const ALL_ROLES = Object.values(ROLE_KEYS);
const MANAGERS = [ROLE_KEYS.GLOBAL_ADMIN, ROLE_KEYS.SYSTEM_ADMIN, ROLE_KEYS.HR];

describe('skills catalogue role reach', () => {
  it.each(['list', 'scale'])('%s is readable by every role', (h) => {
    for (const role of ALL_ROLES) {
      expect({ role, ok: roleCanReach(role, SkillsController, h) }).toEqual({
        role,
        ok: true,
      });
    }
  });

  it.each([
    'setScale',
    'legacy',
    'mapLegacy',
    'reverse',
    'create',
    'update',
    'archive',
    'restore',
  ])('%s is for catalogue managers only', (h) => {
    for (const role of ALL_ROLES) {
      expect({ role, ok: roleCanReach(role, SkillsController, h) }).toEqual({
        role,
        ok: MANAGERS.includes(role),
      });
    }
  });

  it('expire is admitted exactly like the other employee-skill writes', () => {
    for (const role of ALL_ROLES) {
      expect(roleCanReach(role, EmployeeSkillsController, 'expire')).toBe(
        roleCanReach(role, EmployeeSkillsController, 'update'),
      );
    }
  });

  it('requirements and the matrix are readable by every role; writes are for catalogue managers', () => {
    for (const h of ['list', 'matrix']) {
      for (const role of ALL_ROLES) {
        expect({
          h,
          role,
          ok: roleCanReach(role, SkillRequirementsController, h),
        }).toEqual({ h, role, ok: true });
      }
    }
    for (const h of ['create', 'update', 'archive', 'restore']) {
      for (const role of ALL_ROLES) {
        expect({
          h,
          role,
          ok: roleCanReach(role, SkillRequirementsController, h),
        }).toEqual({ h, role, ok: MANAGERS.includes(role) });
      }
    }
  });

  it('the matrix export also needs employees.export, so it is narrower than the matrix', () => {
    const exporters = ALL_ROLES.filter((role) =>
      roleCanReach(role, SkillRequirementsController, 'exportMatrix'),
    );
    for (const role of exporters) {
      expect(roleCanReach(role, SkillRequirementsController, 'matrix')).toBe(
        true,
      );
    }
    expect(exporters).toEqual(
      expect.arrayContaining([ROLE_KEYS.GLOBAL_ADMIN, ROLE_KEYS.HR]),
    );
    expect(exporters).not.toContain(ROLE_KEYS.EMPLOYEE);
  });
});
