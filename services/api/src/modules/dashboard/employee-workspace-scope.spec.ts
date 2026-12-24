import { ENTITLEMENT_GATED_MODULES } from '../../common/constants/tenant-features';
import {
  approvalModulesNotOffered,
  resolveEmployeeWorkspaceScope,
} from './employee-workspace-scope';

const allOffered = async () => true;

describe('resolveEmployeeWorkspaceScope (WP-13.S1)', () => {
  it('shows a frontline employee only the modules their privileges reach', async () => {
    const scope = await resolveEmployeeWorkspaceScope(
      {
        permissionKeys: [
          'attendance.read.own',
          'leave-requests.create',
          'inbox.read',
        ],
      },
      { privileged: false, isOffered: allOffered },
    );
    expect(scope).toEqual({
      attendance: true,
      leave: true,
      timesheets: false,
      payroll: false,
      onboarding: false,
      claims: false,
      loans: false,
      benefits: false,
      approvals: false,
      notices: true,
    });
  });

  it('hides a module the plan does not offer even when the privilege is held', async () => {
    const scope = await resolveEmployeeWorkspaceScope(
      { permissionKeys: ['payslips.read-own', 'timesheets.read'] },
      {
        privileged: false,
        isOffered: async (feature) => feature !== 'payroll',
      },
    );
    expect(scope.payroll).toBe(false);
    expect(scope.timesheets).toBe(true);
  });

  it('lets a privileged role skip the privilege check but never the entitlement check', async () => {
    const scope = await resolveEmployeeWorkspaceScope(
      { permissionKeys: [] },
      {
        privileged: true,
        isOffered: async (feature) => feature !== 'payroll',
      },
    );
    expect(scope.payroll).toBe(false);
    expect(scope.leave).toBe(true);
    expect(scope.approvals).toBe(true);
  });

  it('shows nothing gated to a caller with no privileges', async () => {
    const scope = await resolveEmployeeWorkspaceScope(
      { permissionKeys: [] },
      { privileged: false, isOffered: allOffered },
    );
    expect(Object.values(scope).every((visible) => visible === false)).toBe(
      true,
    );
  });
});

describe('approvalModulesNotOffered', () => {
  it('lists the approval modules whose feature the plan lacks', async () => {
    const hidden = await approvalModulesNotOffered(
      ENTITLEMENT_GATED_MODULES,
      async (feature) => feature !== 'leave',
    );
    expect(hidden).toContain('leave');
    expect(hidden).not.toContain('attendance');
  });

  it('lists nothing when every feature is offered', async () => {
    await expect(
      approvalModulesNotOffered(ENTITLEMENT_GATED_MODULES, allOffered),
    ).resolves.toEqual([]);
  });
});
