import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import { ClearanceController } from './clearance.controller';

/*
 * DP-MASTER WP-14.S4. Evaluated through the guard's own decision function against what
 * provisioning really grants each of the nine system roles. Everyone may read (what a person
 * sees is narrowed by reach in the service); opening, finishing and waiving belong to HR and
 * the administrators, so neither the leaver nor their manager can clear themselves.
 */
const ALL_ROLES = Object.values(ROLE_KEYS);
const CLEARERS: string[] = [
  ROLE_KEYS.GLOBAL_ADMIN,
  ROLE_KEYS.SYSTEM_ADMIN,
  ROLE_KEYS.HR,
];
const READ = ['list', 'detail', 'latest'];
const CLEAR = ['pending', 'open', 'waive', 'complete'];

describe('who reaches clearance', () => {
  it('covers every handler the controller declares', () => {
    const names = Object.getOwnPropertyNames(ClearanceController.prototype)
      .filter((name) => name !== 'constructor')
      .sort();
    expect(names).toEqual([...READ, ...CLEAR].sort());
  });

  it.each(READ)('%s is reachable by every role', (handler) => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        reaches: roleCanReach(role, ClearanceController, handler),
      }).toEqual({ role, reaches: true });
    }
  });

  it.each(CLEAR)('%s is for HR and the administrators only', (handler) => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        reaches: roleCanReach(role, ClearanceController, handler),
      }).toEqual({ role, reaches: CLEARERS.includes(role) });
    }
  });
});
