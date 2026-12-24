import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import { ServiceCasesController } from './service-cases.controller';

/*
 * DP-MASTER WP-13.S5. Who reaches service cases, proven on the nine shipped system roles through the guard's
 * own decision function. Every role with an employee workspace sees and answers on its own cases; working a
 * queue is HR, payroll and the two administrators (queue membership narrows it further in the service);
 * shaping queues and routes is HR and the two administrators. The system customizer holds no workspace.
 */
const ADMINS = [ROLE_KEYS.GLOBAL_ADMIN, ROLE_KEYS.SYSTEM_ADMIN];
const ALL = Object.values(ROLE_KEYS);
const REQUESTERS = ALL.filter((r) => r !== ROLE_KEYS.SYSTEM_CUSTOMIZER);
const HANDLERS = [...ADMINS, ROLE_KEYS.HR, ROLE_KEYS.PAYROLL_MANAGER];
const MANAGERS = [...ADMINS, ROLE_KEYS.HR];

const CASES: Array<[string, string[]]> = [
  ['mine', REQUESTERS],
  ['mineGet', REQUESTERS],
  ['requesterComment', REQUESTERS],
  ['requesterAttach', REQUESTERS],
  ['requesterDownload', REQUESTERS],
  ['confirm', REQUESTERS],
  ['reopen', REQUESTERS],
  ['queue', HANDLERS],
  ['handlerGet', HANDLERS],
  ['claim', HANDLERS],
  ['assign', HANDLERS],
  ['setStatus', HANDLERS],
  ['handlerComment', HANDLERS],
  ['handlerAttach', HANDLERS],
  ['handlerDownload', HANDLERS],
  ['manageCases', MANAGERS],
  ['requeue', MANAGERS],
  ['queues', MANAGERS],
  ['options', MANAGERS],
  ['createQueue', MANAGERS],
  ['updateQueue', MANAGERS],
  ['setMembers', MANAGERS],
  ['setRoute', MANAGERS],
  ['sweep', MANAGERS],
];

describe('service cases role reach', () => {
  it.each(CASES)('%s', (handler, reach) => {
    for (const role of ALL) {
      expect({
        role,
        ok: roleCanReach(role, ServiceCasesController, handler),
      }).toEqual({ role, ok: reach.includes(role) });
    }
  });
});
