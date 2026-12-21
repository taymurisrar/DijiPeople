import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import {
  WorkAssetReportsController,
  WorkAssetSchedulesController,
} from './work-asset-care.controller';

/*
 * DP-MASTER WP-14.S5. Evaluated through the guard's own decision function against what
 * provisioning really grants each of the nine system roles. Schedules and closing a report
 * are for the people who keep the register (administrators, HR, managers; the service then
 * narrows closing and the manual pass to organisation reach). Filing and reading a report are
 * open to every role: the service restricts them to the holder, the reporter or a keeper.
 */
const ALL_ROLES = Object.values(ROLE_KEYS);
const KEEPERS: string[] = [
  ROLE_KEYS.GLOBAL_ADMIN,
  ROLE_KEYS.SYSTEM_ADMIN,
  ROLE_KEYS.HR,
  ROLE_KEYS.MANAGER,
];
const SCHEDULES = ['list', 'create', 'run', 'update'];
const REPORTS_OPEN = ['list', 'detail', 'file'];
const REPORTS_KEEPERS = ['close'];

describe('who reaches asset care', () => {
  it('covers every handler the controllers declare', () => {
    const names = (controller: { prototype: object }) =>
      Object.getOwnPropertyNames(controller.prototype)
        .filter((name) => name !== 'constructor')
        .sort();
    expect(names(WorkAssetSchedulesController)).toEqual([...SCHEDULES].sort());
    expect(names(WorkAssetReportsController)).toEqual(
      [...REPORTS_OPEN, ...REPORTS_KEEPERS].sort(),
    );
  });

  it.each(SCHEDULES)('schedule %s is for the register keepers', (handler) => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        reaches: roleCanReach(role, WorkAssetSchedulesController, handler),
      }).toEqual({ role, reaches: KEEPERS.includes(role) });
    }
  });

  it.each(REPORTS_OPEN)('report %s is reachable by every role', (handler) => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        reaches: roleCanReach(role, WorkAssetReportsController, handler),
      }).toEqual({ role, reaches: true });
    }
  });

  it.each(REPORTS_KEEPERS)(
    'report %s is for the register keepers',
    (handler) => {
      for (const role of ALL_ROLES) {
        expect({
          role,
          reaches: roleCanReach(role, WorkAssetReportsController, handler),
        }).toEqual({ role, reaches: KEEPERS.includes(role) });
      }
    },
  );
});
