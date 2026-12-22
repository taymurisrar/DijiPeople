import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import { KnowledgeController } from './knowledge.controller';

/*
 * DP-MASTER WP-13.S7. Who reaches the knowledge base, proven on the nine shipped system roles through
 * the guard's own decision function. Reading is open to every role with an employee workspace (the
 * service narrows it to the audience); writing, versioning, publishing, archiving and linking are HR
 * and the two administrators. The system customizer holds no employee workspace.
 */
const ADMINS = [ROLE_KEYS.GLOBAL_ADMIN, ROLE_KEYS.SYSTEM_ADMIN];
const ALL = Object.values(ROLE_KEYS);
const READERS = ALL.filter((r) => r !== ROLE_KEYS.SYSTEM_CUSTOMIZER);
const AUTHORS = [...ADMINS, ROLE_KEYS.HR];

const CASES: Array<[string, string[]]> = [
  ['search', READERS],
  ['get', READERS],
  ['linked', READERS],
  ['manageList', AUTHORS],
  ['manageGet', AUTHORS],
  ['audienceOptions', AUTHORS],
  ['create', AUTHORS],
  ['update', AUTHORS],
  ['publish', AUTHORS],
  ['archive', AUTHORS],
  ['link', AUTHORS],
  ['unlink', AUTHORS],
];

describe('knowledge role reach', () => {
  it.each(CASES)('%s', (handler, reach) => {
    for (const role of ALL) {
      expect({
        role,
        ok: roleCanReach(role, KnowledgeController, handler),
      }).toEqual({ role, ok: reach.includes(role) });
    }
  });
});
