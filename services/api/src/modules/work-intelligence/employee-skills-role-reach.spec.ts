import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import {
  provisionedUser,
  roleCanReach,
} from '../../common/testing/provisioned-role-user';
import { EmployeeSkillsController } from './employee-skills.controller';
import { assertCanWriteSkills } from './employee-skills.service';
import {
  WorkRetainerSetupController,
  WorkRetainersController,
} from './work-retainers.controller';
import { assertPeopleReach } from './work-planning.service';

/*
 * DP-MASTER WP-15.S2 residuals. Skills reuse employees.read / employees.update and
 * retainers reuse projects.*; no new permission key was needed, so this proves what the
 * EXISTING grants give each of the nine system roles, then what the service-level
 * reach checks take away from them.
 */
const ALL_ROLES = Object.values(ROLE_KEYS);
const asUser = (role: (typeof ALL_ROLES)[number]) =>
  provisionedUser(role) as unknown as AuthenticatedUser;
const passes = (fn: () => void) => {
  try {
    fn();
    return true;
  } catch {
    return false;
  }
};

describe('employee skills', () => {
  const READERS = [
    ROLE_KEYS.GLOBAL_ADMIN,
    ROLE_KEYS.SYSTEM_ADMIN,
    ROLE_KEYS.CEO,
    ROLE_KEYS.MANAGER,
    ROLE_KEYS.HR,
    ROLE_KEYS.PAYROLL_MANAGER,
    ROLE_KEYS.EMPLOYEE,
  ];
  const ROUTE_WRITERS = [
    ROLE_KEYS.GLOBAL_ADMIN,
    ROLE_KEYS.SYSTEM_ADMIN,
    ROLE_KEYS.MANAGER,
    ROLE_KEYS.HR,
    ROLE_KEYS.EMPLOYEE,
  ];

  it.each(['list', 'mine'])(
    '%s: the route admits the employees readers',
    (h) => {
      for (const role of ALL_ROLES) {
        expect({
          role,
          reaches: roleCanReach(role, EmployeeSkillsController, h),
        }).toEqual({
          role,
          reaches: READERS.includes(role),
        });
      }
    },
  );

  it.each(['create', 'update', 'verify', 'revoke', 'remove'])(
    '%s: the route admits the employees writers',
    (h) => {
      for (const role of ALL_ROLES) {
        expect({
          role,
          reaches: roleCanReach(role, EmployeeSkillsController, h),
        }).toEqual({
          role,
          reaches: ROUTE_WRITERS.includes(role),
        });
      }
    },
  );

  it('the service then refuses the employee: they read their own skills, never write them', () => {
    expect(passes(() => assertCanWriteSkills(asUser(ROLE_KEYS.EMPLOYEE)))).toBe(
      false,
    );
    for (const role of [
      ROLE_KEYS.GLOBAL_ADMIN,
      ROLE_KEYS.SYSTEM_ADMIN,
      ROLE_KEYS.MANAGER,
      ROLE_KEYS.HR,
    ]) {
      expect({
        role,
        ok: passes(() => assertCanWriteSkills(asUser(role))),
      }).toEqual({
        role,
        ok: true,
      });
    }
  });
});

describe('retainers', () => {
  it('hours consumption: the route admits projects readers, the service only wider people reach', () => {
    const route = [
      ROLE_KEYS.GLOBAL_ADMIN,
      ROLE_KEYS.SYSTEM_ADMIN,
      ROLE_KEYS.CEO,
      ROLE_KEYS.MANAGER,
      ROLE_KEYS.EMPLOYEE,
    ];
    for (const role of ALL_ROLES) {
      expect({
        role,
        reaches: roleCanReach(role, WorkRetainersController, 'consumption'),
      }).toEqual({ role, reaches: route.includes(role) });
    }
    expect(passes(() => assertPeopleReach(asUser(ROLE_KEYS.EMPLOYEE)))).toBe(
      false,
    );
  });

  it('terms are written only by the roles that write projects', () => {
    const writers = [ROLE_KEYS.GLOBAL_ADMIN, ROLE_KEYS.SYSTEM_ADMIN];
    for (const h of ['create', 'update', 'remove']) {
      for (const role of ALL_ROLES) {
        expect({
          role,
          h,
          reaches: roleCanReach(role, WorkRetainerSetupController, h),
        }).toEqual({ role, h, reaches: writers.includes(role) });
      }
    }
  });
});
