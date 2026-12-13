import { ROLE_KEYS } from './rbac-matrix';
import {
  provisionedUser,
  roleCanReach,
} from '../testing/provisioned-role-user';
import { hasElevatedTenantRole } from '../security/elevated-tenant-roles';
import {
  WorkOpenShiftsController,
  WorkRosterController,
  WorkShiftSwapsController,
} from '../../modules/work-items/work-roster.controller';

/*
 * DP-MASTER WP-09.S3. Who reaches the roster, asked of the shipped role definitions
 * through the guard's own decision function - not of a list a test author typed.
 *
 *   read   = roster.read   -> employee, CEO, manager, HR, both admins
 *   manage = roster.manage -> manager, HR, both admins   (never the employee or CEO)
 *   exception (override approved leave) -> HR and the admins, never a manager
 *
 * The employee's own actions (claim, request, answer, cancel a swap) ride on read;
 * the service then holds them to their own records by employee identity.
 */
const ROLES = Object.values(ROLE_KEYS);

const READ: Array<[{ prototype: object }, string]> = [
  [WorkRosterController, 'list'],
  [WorkRosterController, 'mine'],
  [WorkRosterController, 'shifts'],
  [WorkOpenShiftsController, 'list'],
  [WorkOpenShiftsController, 'claim'],
  [WorkShiftSwapsController, 'create'],
  [WorkShiftSwapsController, 'list'],
  [WorkShiftSwapsController, 'candidates'],
  [WorkShiftSwapsController, 'candidateShifts'],
  [WorkShiftSwapsController, 'respond'],
  [WorkShiftSwapsController, 'cancel'],
];
const MANAGE: Array<[{ prototype: object }, string]> = [
  [WorkRosterController, 'coverage'],
  [WorkRosterController, 'upsertEntry'],
  [WorkRosterController, 'clearEntry'],
  [WorkOpenShiftsController, 'create'],
  [WorkOpenShiftsController, 'cancel'],
  [WorkShiftSwapsController, 'decide'],
];

const READERS = [
  ROLE_KEYS.GLOBAL_ADMIN,
  ROLE_KEYS.SYSTEM_ADMIN,
  ROLE_KEYS.CEO,
  ROLE_KEYS.MANAGER,
  ROLE_KEYS.HR,
  ROLE_KEYS.EMPLOYEE,
];
const MANAGERS = [
  ROLE_KEYS.GLOBAL_ADMIN,
  ROLE_KEYS.SYSTEM_ADMIN,
  ROLE_KEYS.MANAGER,
  ROLE_KEYS.HR,
];

describe('roster reach by role', () => {
  it('covers every role and every handler', () => {
    expect(ROLES).toHaveLength(9);
    const all = [
      WorkRosterController,
      WorkOpenShiftsController,
      WorkShiftSwapsController,
    ]
      .flatMap((c) =>
        Object.getOwnPropertyNames(c.prototype).filter(
          (n) => n !== 'constructor',
        ),
      )
      .sort();
    expect(all).toEqual(
      [...READ, ...MANAGE].map(([, handler]) => handler).sort(),
    );
  });

  it.each(ROLES)('read handlers: %s', (role) => {
    for (const [controller, handler] of READ) {
      expect([role, handler, roleCanReach(role, controller, handler)]).toEqual([
        role,
        handler,
        READERS.includes(role),
      ]);
    }
  });

  it.each(ROLES)('manage handlers: %s', (role) => {
    for (const [controller, handler] of MANAGE) {
      expect([role, handler, roleCanReach(role, controller, handler)]).toEqual([
        role,
        handler,
        MANAGERS.includes(role),
      ]);
    }
  });

  it('holds roster.exception for HR and the admins only', () => {
    for (const role of ROLES) {
      const held =
        hasElevatedTenantRole({ roleKeys: [role] }) ||
        provisionedUser(role).permissionKeys.includes('roster.exception');
      expect([role, held]).toEqual([
        role,
        role === ROLE_KEYS.HR ||
          role === ROLE_KEYS.SYSTEM_ADMIN ||
          role === ROLE_KEYS.GLOBAL_ADMIN,
      ]);
    }
  });

  it('gives an employee no manage key and a manager no exception key', () => {
    expect(provisionedUser(ROLE_KEYS.EMPLOYEE).permissionKeys).not.toContain(
      'roster.manage',
    );
    expect(provisionedUser(ROLE_KEYS.MANAGER).permissionKeys).not.toContain(
      'roster.exception',
    );
  });
});
