import {
  TENANT_FEATURE_KEYS,
  type TenantFeatureKey,
} from '../../common/constants/tenant-features';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';

/**
 * WP-13.S1 — which sections of the employee workspace a caller may be shown.
 *
 * A section needs BOTH halves: the tenant's plan offers the module, and the
 * caller holds a privilege that already reaches the module's own endpoint. The
 * workspace composes existing services, so it must not become a side door that
 * shows a frontline employee a payroll or recruitment surface the module's own
 * controller would refuse. This is presentation scope only: every linked
 * screen and API still enforces its own guards (UI gating is cosmetic).
 *
 * A privileged role bypasses the privilege half exactly as `actions()` already
 * does in the dashboard, but never the entitlement half: a plan that does not
 * sell payroll does not sell it to an owner either.
 */
export type EmployeeWorkspaceScope = {
  attendance: boolean;
  leave: boolean;
  timesheets: boolean;
  payroll: boolean;
  onboarding: boolean;
  claims: boolean;
  loans: boolean;
  benefits: boolean;
  approvals: boolean;
  notices: boolean;
};

type Rule = {
  /** Plan feature that must be offered; null when the module is not sold as a feature. */
  feature: TenantFeatureKey | null;
  /** Any one of these privileges reaches the module's read surface. */
  anyOf: readonly string[];
};

export const EMPLOYEE_WORKSPACE_RULES: Readonly<
  Record<keyof EmployeeWorkspaceScope, Rule>
> = {
  attendance: {
    feature: TENANT_FEATURE_KEYS.ATTENDANCE,
    anyOf: ['attendance.read', 'attendance.read.own'],
  },
  leave: {
    feature: TENANT_FEATURE_KEYS.LEAVE,
    anyOf: ['leave-requests.read', 'leave-requests.create'],
  },
  timesheets: {
    feature: TENANT_FEATURE_KEYS.TIMESHEETS,
    anyOf: ['timesheets.read', 'timesheets.write'],
  },
  payroll: {
    feature: TENANT_FEATURE_KEYS.PAYROLL,
    anyOf: ['payslips.read-own'],
  },
  onboarding: {
    feature: TENANT_FEATURE_KEYS.ONBOARDING,
    anyOf: ['onboarding.read'],
  },
  claims: { feature: null, anyOf: ['claims.read-own', 'claims.read-all'] },
  loans: { feature: null, anyOf: ['loans.read-own', 'loans.read-all'] },
  benefits: {
    feature: null,
    anyOf: ['benefits.read-own', 'benefits.read'],
  },
  approvals: {
    feature: null,
    anyOf: [
      'approvals.read',
      'approvals.readOwn',
      'approvals.readAssigned',
      'approvals.readTeam',
      'approvals.manage',
    ],
  },
  notices: {
    feature: TENANT_FEATURE_KEYS.NOTIFICATIONS,
    anyOf: ['inbox.read'],
  },
};

export async function resolveEmployeeWorkspaceScope(
  user: Pick<AuthenticatedUser, 'permissionKeys'>,
  options: {
    privileged: boolean;
    isOffered: (feature: TenantFeatureKey) => Promise<boolean>;
  },
): Promise<EmployeeWorkspaceScope> {
  const held = new Set(user.permissionKeys ?? []);
  const entries = await Promise.all(
    (
      Object.entries(EMPLOYEE_WORKSPACE_RULES) as Array<
        [keyof EmployeeWorkspaceScope, Rule]
      >
    ).map(async ([key, rule]) => {
      const privileged =
        options.privileged ||
        rule.anyOf.some((permission) => held.has(permission));
      if (!privileged) return [key, false] as const;
      if (rule.feature && !(await options.isOffered(rule.feature))) {
        return [key, false] as const;
      }
      return [key, true] as const;
    }),
  );
  return Object.fromEntries(entries) as EmployeeWorkspaceScope;
}

/**
 * Approval `moduleKey`s whose plan feature is not offered, so a queue of
 * approvals never lists work in a module the tenant does not have.
 */
export async function approvalModulesNotOffered(
  gatedModules: Readonly<Record<string, TenantFeatureKey>>,
  isOffered: (feature: TenantFeatureKey) => Promise<boolean>,
): Promise<string[]> {
  const hidden: string[] = [];
  const cache = new Map<TenantFeatureKey, boolean>();
  for (const [moduleKey, feature] of Object.entries(gatedModules)) {
    if (!cache.has(feature)) cache.set(feature, await isOffered(feature));
    if (!cache.get(feature)) hidden.push(moduleKey);
  }
  return hidden;
}
