import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import { AnnouncementsController } from './announcements.controller';

/*
 * DP-MASTER WP-13.S2. Who reaches announcements, proven on the nine shipped system roles through the
 * guard's own decision function. Reading is open to every role that has an employee workspace (the
 * service narrows it to the audience); authoring, publishing, archiving and the per-person receipt
 * list are HR and the two administrators. The system customizer holds no employee workspace.
 */
const ADMINS = [ROLE_KEYS.GLOBAL_ADMIN, ROLE_KEYS.SYSTEM_ADMIN];
const ALL = Object.values(ROLE_KEYS);
const READERS = ALL.filter((r) => r !== ROLE_KEYS.SYSTEM_CUSTOMIZER);
const AUTHORS = [...ADMINS, ROLE_KEYS.HR];

const CASES: Array<[string, string[]]> = [
  ['feed', READERS],
  ['get', READERS],
  ['markRead', READERS],
  ['manageList', AUTHORS],
  ['audienceOptions', AUTHORS],
  ['create', AUTHORS],
  ['update', AUTHORS],
  ['publish', AUTHORS],
  ['archive', AUTHORS],
  ['receipts', AUTHORS],
];

describe('announcements role reach', () => {
  it.each(CASES)('%s', (handler, reach) => {
    for (const role of ALL) {
      expect({
        role,
        ok: roleCanReach(role, AnnouncementsController, handler),
      }).toEqual({ role, ok: reach.includes(role) });
    }
  });
});
