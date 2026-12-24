import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import { KpiSourcesController } from './kpi-sources.controller';

/*
 * DP-MASTER WP-31.S3. Who reaches KPI measurement sources, proven on the nine shipped system
 * roles through the guard's own decision function. Every role reads the registry and its own
 * measurements (the service narrows everyone without kpi.assign to their own non-financial
 * results); binding a version to a source is part of authoring, so HR and the administrators.
 */
const ALL_ROLES = Object.values(ROLE_KEYS);
const MANAGERS = [ROLE_KEYS.GLOBAL_ADMIN, ROLE_KEYS.SYSTEM_ADMIN, ROLE_KEYS.HR];

describe('KPI measurement sources role reach', () => {
  it('covers the nine system roles', () => {
    expect(ALL_ROLES).toHaveLength(9);
  });

  it.each(['registry', 'measure'])('%s is reachable by every role', (h) => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        ok: roleCanReach(role, KpiSourcesController, h),
      }).toEqual({ role, ok: true });
    }
  });

  it.each(['bindings', 'save', 'remove'])(
    '%s is for KPI managers only',
    (h) => {
      for (const role of ALL_ROLES) {
        expect({
          role,
          ok: roleCanReach(role, KpiSourcesController, h),
        }).toEqual({ role, ok: MANAGERS.includes(role) });
      }
    },
  );
});
