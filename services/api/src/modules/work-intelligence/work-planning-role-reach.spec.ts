import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import {
  provisionedUser,
  roleCanReach,
} from '../../common/testing/provisioned-role-user';
import { WorkPlanningController } from './work-planning.controller';
import { assertPeopleReach } from './work-planning.service';

/*
 * DP-MASTER WP-15.S2. Project budget burn and the forecast aggregate other people's
 * time, so two doors guard them: the route (projects.read), then the service, which
 * refuses a caller whose reach on people is no wider than themselves. Evaluated
 * against what provisioning really grants each of the nine system roles.
 */
const ALL_ROLES = Object.values(ROLE_KEYS);
// Roles whose provisioned grants carry projects.read.
const ROUTE = [
  ROLE_KEYS.GLOBAL_ADMIN,
  ROLE_KEYS.SYSTEM_ADMIN,
  ROLE_KEYS.CEO,
  ROLE_KEYS.MANAGER,
  ROLE_KEYS.EMPLOYEE,
];
// Of those, the roles that also reach people beyond themselves.
const PEOPLE = [
  ROLE_KEYS.GLOBAL_ADMIN,
  ROLE_KEYS.SYSTEM_ADMIN,
  ROLE_KEYS.CEO,
  ROLE_KEYS.MANAGER,
];

const admitted = (role: (typeof ALL_ROLES)[number]) => {
  try {
    assertPeopleReach(provisionedUser(role) as unknown as AuthenticatedUser);
    return true;
  } catch {
    return false;
  }
};

describe('who reaches project budget burn and the delivery forecast', () => {
  it.each(['budget', 'forecast'])(
    '%s: the route admits the projects readers',
    (handler) => {
      for (const role of ALL_ROLES) {
        expect({
          role,
          reaches: roleCanReach(role, WorkPlanningController, handler),
        }).toEqual({ role, reaches: ROUTE.includes(role) });
      }
    },
  );

  it('the service then refuses an employee, whose reach on people is only themselves', () => {
    for (const role of ROUTE) {
      expect({ role, admitted: admitted(role) }).toEqual({
        role,
        admitted: PEOPLE.includes(role),
      });
    }
    expect(admitted(ROLE_KEYS.EMPLOYEE)).toBe(false);
  });

  it('gives HR, recruiter, payroll and customizer nothing', () => {
    for (const role of [
      ROLE_KEYS.HR,
      ROLE_KEYS.RECRUITER,
      ROLE_KEYS.PAYROLL_MANAGER,
      ROLE_KEYS.SYSTEM_CUSTOMIZER,
    ]) {
      expect(roleCanReach(role, WorkPlanningController, 'budget')).toBe(false);
      expect(roleCanReach(role, WorkPlanningController, 'forecast')).toBe(
        false,
      );
    }
  });
});
