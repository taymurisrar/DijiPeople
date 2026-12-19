import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import { WorkBlockersController } from './work-blockers.controller';
import { WorkDowntimeController } from './work-downtime.controller';

/*
 * DP-MASTER WP-38.S3. Downtime events remove capacity from the people they name, so
 * recording one is not an ordinary work-items.write act. Evaluated through the guard's
 * own decision function against what provisioning really grants each of the nine
 * system roles, so a role that "should not" reach a route is proven not to.
 *
 * Reading: the administrators, the CEO (tenant-wide), HR and managers (their own
 * reporting line - the service narrows the rows). Recording, closing, reviewing the
 * cause and voiding: the administrators, HR and managers; the CEO reads only.
 */
const READ = [
  ROLE_KEYS.GLOBAL_ADMIN,
  ROLE_KEYS.SYSTEM_ADMIN,
  ROLE_KEYS.CEO,
  ROLE_KEYS.HR,
  ROLE_KEYS.MANAGER,
];
const MANAGE = [
  ROLE_KEYS.GLOBAL_ADMIN,
  ROLE_KEYS.SYSTEM_ADMIN,
  ROLE_KEYS.HR,
  ROLE_KEYS.MANAGER,
];
const ALL_ROLES = Object.values(ROLE_KEYS);

const READ_ROUTES = ['list', 'summary', 'findOne'];
const MANAGE_ROUTES = [
  'create',
  'update',
  'setCause',
  'voidEvent',
  'confirm',
  'reject',
];
// Self-reporting: the one downtime privilege an employee holds (the administrators hold every
// privilege). Managers, HR and the CEO review
// and record; they do not hold it, so a reviewer is never also a self-reporter by role.
const REPORT = [
  ROLE_KEYS.EMPLOYEE,
  ROLE_KEYS.GLOBAL_ADMIN,
  ROLE_KEYS.SYSTEM_ADMIN,
];
const REPORT_ROUTES = ['report', 'mine'];

describe('who reaches the downtime routes', () => {
  it.each(READ_ROUTES)('%s: read roles only', (handler) => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        reaches: roleCanReach(role, WorkDowntimeController, handler),
      }).toEqual({ role, reaches: READ.includes(role) });
    }
  });

  it.each(MANAGE_ROUTES)('%s: manage roles only', (handler) => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        reaches: roleCanReach(role, WorkDowntimeController, handler),
      }).toEqual({ role, reaches: MANAGE.includes(role) });
    }
  });

  it.each(REPORT_ROUTES)('%s: the reporting role only', (handler) => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        reaches: roleCanReach(role, WorkDowntimeController, handler),
      }).toEqual({ role, reaches: REPORT.includes(role) });
    }
  });

  it('gives the CEO read but not manage, and employee and the rest nothing', () => {
    expect(roleCanReach(ROLE_KEYS.CEO, WorkDowntimeController, 'list')).toBe(
      true,
    );
    expect(roleCanReach(ROLE_KEYS.CEO, WorkDowntimeController, 'create')).toBe(
      false,
    );
    for (const role of [
      ROLE_KEYS.EMPLOYEE,
      ROLE_KEYS.SYSTEM_CUSTOMIZER,
      ROLE_KEYS.RECRUITER,
      ROLE_KEYS.PAYROLL_MANAGER,
    ]) {
      expect(roleCanReach(role, WorkDowntimeController, 'list')).toBe(false);
      expect(roleCanReach(role, WorkDowntimeController, 'create')).toBe(false);
    }
  });
});

/*
 * Routing a blocker reuses work-items.write exactly as raising and escalating one do:
 * the service decides who may act on a given blocker. The routes must be reachable by
 * the same roles as the sibling blocker routes, no wider and no narrower.
 */
describe('who reaches the blocker routing routes', () => {
  it('route and routing follow the escalate and list routes role by role', () => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        route: roleCanReach(role, WorkBlockersController, 'route'),
      }).toEqual({
        role,
        route: roleCanReach(role, WorkBlockersController, 'escalate'),
      });
      expect({
        role,
        routing: roleCanReach(role, WorkBlockersController, 'routing'),
      }).toEqual({
        role,
        routing: roleCanReach(role, WorkBlockersController, 'list'),
      });
    }
  });
});
