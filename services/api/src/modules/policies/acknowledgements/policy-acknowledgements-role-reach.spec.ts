import { ROLE_KEYS } from '../../../common/constants/rbac-matrix';
import { roleCanReach } from '../../../common/testing/provisioned-role-user';
import { PolicyAcknowledgementsController } from './policy-acknowledgements.controller';

/*
 * DP-MASTER WP-13.S3. Who reaches policy acknowledgement campaigns, proven on the nine shipped system
 * roles through the guard's own decision function. Every role with an employee workspace reads and
 * acknowledges its own requests (the service narrows to the audience). Launching, reminding, closing,
 * versioning and the per-person status list follow policies.manage, which today is the two
 * administrators, HR and payroll manager. The system customizer holds no employee workspace.
 */
const ALL = Object.values(ROLE_KEYS);
const READERS = ALL.filter((r) => r !== ROLE_KEYS.SYSTEM_CUSTOMIZER);
const MANAGERS = [
  ROLE_KEYS.GLOBAL_ADMIN,
  ROLE_KEYS.SYSTEM_ADMIN,
  ROLE_KEYS.HR,
  ROLE_KEYS.PAYROLL_MANAGER,
];

const CASES: Array<[string, string[]]> = [
  ['mine', READERS],
  ['mineGet', READERS],
  ['acknowledge', READERS],
  ['manageList', MANAGERS],
  ['policyOptions', MANAGERS],
  ['audienceOptions', MANAGERS],
  ['create', MANAGERS],
  ['manageGet', MANAGERS],
  ['remind', MANAGERS],
  ['close', MANAGERS],
  ['newVersion', MANAGERS],
];

describe('policy acknowledgements role reach', () => {
  it.each(CASES)('%s', (handler, reach) => {
    for (const role of ALL) {
      expect({
        role,
        ok: roleCanReach(role, PolicyAcknowledgementsController, handler),
      }).toEqual({ role, ok: reach.includes(role) });
    }
  });
});
