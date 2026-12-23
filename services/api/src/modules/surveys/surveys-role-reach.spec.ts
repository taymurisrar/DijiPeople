import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import { SurveysController } from './surveys.controller';

/*
 * DP-MASTER WP-13.S8. Who reaches surveys, proven on the nine shipped system roles through the guard's
 * own decision function. Every role with an employee workspace lists, opens and answers the surveys
 * addressed to it; authoring, opening, closing, reminders and the tenant threshold are HR and the two
 * administrators; reading the aggregate results is HR and the two administrators too, and no route at
 * all returns an individual's answers. The system customizer holds no employee workspace.
 */
const ADMINS = [ROLE_KEYS.GLOBAL_ADMIN, ROLE_KEYS.SYSTEM_ADMIN];
const ALL = Object.values(ROLE_KEYS);
const READERS = ALL.filter((r) => r !== ROLE_KEYS.SYSTEM_CUSTOMIZER);
const AUTHORS = [...ADMINS, ROLE_KEYS.HR];

const CASES: Array<[string, string[]]> = [
  ['mine', READERS],
  ['get', READERS],
  ['respond', READERS],
  ['manageList', AUTHORS],
  ['manageGet', AUTHORS],
  ['audienceOptions', AUTHORS],
  ['settings', AUTHORS],
  ['saveSettings', AUTHORS],
  ['create', AUTHORS],
  ['update', AUTHORS],
  ['open', AUTHORS],
  ['close', AUTHORS],
  ['remind', AUTHORS],
  ['results', AUTHORS],
];

describe('surveys role reach', () => {
  it.each(CASES)('%s', (handler, reach) => {
    for (const role of ALL) {
      expect({
        role,
        ok: roleCanReach(role, SurveysController, handler),
      }).toEqual({ role, ok: reach.includes(role) });
    }
  });
});
