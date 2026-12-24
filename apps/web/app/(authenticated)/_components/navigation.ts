import { FEATURE_KEYS, PERMISSION_KEYS, ROLE_KEYS } from "@/lib/security-keys";
import {
  isVisibleByRules,
  type VisibilityRule,
} from "@/lib/runtime/visibility.resolver";
import type { VisibilityPlacement } from "@/lib/runtime/visibility-placement";
import {
  buildCustomModuleNavItems,
  composeDashboardNavItems,
  type CustomModuleSummary,
} from "@/lib/runtime/custom-modules/custom-module-navigation";
import { isSelfServiceUser } from "@/lib/permissions";
import { BusinessUnitAccessSummary } from "../_lib/business-unit-access";

export type DashboardNavItem = {
  hiddenForSelfService?: boolean;
  /*
   * The same declarative rules used on tabs, form sections, settings nav and
   * commands, so hiding a sidebar entry from a role, team, department,
   * business unit, organization or designation is written the same way here as
   * anywhere else.
   */
  visibilityRules?: readonly VisibilityRule[];
  href: string;
  label: string;
  requiredAnyPermissions?: string[];
  requiredFeatureKey?: string;
  requiresBusinessUnitScope?: boolean;
  selfServiceHref?: string;
  selfServiceLabel?: string;
  /*
   * BUG-3830 — where the entry points for someone who cannot see the whole
   * module but holds one of these permissions for their own records (Claims →
   * My Claims). Self-service users always get this form of the entry.
   */
  ownScope?: {
    readonly href: string;
    readonly label: string;
    readonly requiredAnyPermissions: readonly string[];
  };
  description: string;
};

export const dashboardNavItems: DashboardNavItem[] = [
  {
    href: "/",
    label: "Overview",
    description: "Platform summary and workspace status.",
  },
  {
    href: "/employees",
    label: "Employees",
    description: "Ready for employee records and org data.",
    requiredFeatureKey: FEATURE_KEYS.EMPLOYEES,
    requiresBusinessUnitScope: true,
    selfServiceHref: "/my-profile",
    selfServiceLabel: "My Profile",
  },
  {
    href: "/leaves",
    label: "Leave",
    description: "Requests, approvals, and policy-driven workflows.",
    requiredFeatureKey: FEATURE_KEYS.LEAVE,
    requiresBusinessUnitScope: true,
    requiredAnyPermissions: [
      PERMISSION_KEYS.LEAVE_REQUESTS_READ,
      PERMISSION_KEYS.LEAVES_READ,
    ],
  },
  {
    href: "/attendance",
    label: "Attendance",
    description: "Check-ins, daily entries, and team attendance visibility.",
    requiredFeatureKey: FEATURE_KEYS.ATTENDANCE,
    requiresBusinessUnitScope: true,
    requiredAnyPermissions: [PERMISSION_KEYS.ATTENDANCE_READ],
  },
  {
    href: "/timesheets",
    label: "Timesheets",
    description: "Weekly work logs and manager approval flow.",
    requiredFeatureKey: FEATURE_KEYS.TIMESHEETS,
    requiresBusinessUnitScope: true,
    requiredAnyPermissions: [PERMISSION_KEYS.TIMESHEETS_READ],
  },
  {
    href: "/projects",
    label: "Projects",
    description: "Project setup, staffing, and future utilization hooks.",
    requiredFeatureKey: FEATURE_KEYS.PROJECTS,
    requiresBusinessUnitScope: true,
    requiredAnyPermissions: [PERMISSION_KEYS.PROJECTS_READ],
  },
  /*
   * WP-06.S1 — work items and queues. Plan-gated by the `work-management`
   * feature (Growth and Enterprise; ADR-0032), so Starter sees none of /work.
   */
  /* WP-18.S1 - role dashboards reuse the work-items permissions; the API decides which role views a caller may open. */
  {
    href: "/work/overview",
    label: "Work Overview",
    description: "Role dashboards with figures that open the lists behind them.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.WORK_ITEMS_READ],
  },
  /* WP-18.S2 - the operations center reuses the work-items permissions; the API decides what each section covers. */
  {
    href: "/work/operations",
    label: "Operations Center",
    description: "Bottlenecks, approval delays, health alerts and accountability in your reach.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.WORK_ITEMS_READ],
  },
  {
    href: "/work",
    label: "My Work",
    description: "Your tasks and service jobs, with status and SLA standing.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.WORK_ITEMS_READ],
  },
  {
    href: "/work/queues",
    label: "Work Queues",
    description: "Queues of work, their SLA standing, and who owns what.",
    hiddenForSelfService: true,
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.WORK_QUEUES_READ],
  },
  /* WP-38.S1 - blockers reuse the work-items permissions - plan-gated by `work-management` (ADR-0032). */
  {
    href: "/work/blockers",
    label: "Blockers",
    description: "What is holding work up, who must act, and for how long.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.WORK_ITEMS_READ],
  },
  /* WP-38.S3 - equipment and asset downtime. Its own work-downtime.read key; plan-gated by `work-management`. */
  {
    href: "/work/downtime",
    label: "Downtime",
    description: "Equipment and asset outages, and the capacity they took from the schedule.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [
      PERMISSION_KEYS.WORK_DOWNTIME_READ,
      PERMISSION_KEYS.WORK_DOWNTIME_REPORT,
    ],
  },
  /* WP-38.S3 / WP-14.S1 - the reusable asset register. Its own work-assets.read key; plan-gated by `work-management`. */
  {
    href: "/work/assets",
    label: "Assets",
    description: "The asset register: who has each asset, and its maintenance history.",
    hiddenForSelfService: true,
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.WORK_ASSETS_READ],
  },
  /* WP-14.S2 - the equipment the signed-in person holds. Open to self-service: every employee may hold an asset. */
  {
    href: "/work/my-assets",
    label: "My assets",
    description: "The equipment issued to you: confirm receipt, or ask for it to be collected.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.WORK_ASSETS_READ],
  },
  /* WP-14.S3 - access requests and the catalogue behind them. Open to self-service: everyone may ask. */
  {
    href: "/work/access",
    label: "Access requests",
    description: "Ask for access to a system or folder, and decide or provision the requests that wait for you.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.ACCESS_REQUESTS_READ],
  },
  {
    href: "/work/access/catalogue",
    label: "Access catalogue",
    description: "The systems and folders people can request, who decides and who provisions each.",
    hiddenForSelfService: true,
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.ACCESS_REQUESTS_MANAGE],
  },
  {
    href: "/work/access/credentials",
    label: "Provider credentials",
    description: "The signing keys providers use to confirm access they have granted or removed.",
    hiddenForSelfService: true,
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.ACCESS_REQUESTS_MANAGE],
  },
  /* WP-14.S4 - clearance of equipment and access when someone leaves or moves. */
  {
    href: "/work/clearance",
    label: "Clearance",
    description: "What a leaver or mover still holds or can reach, and what is left to return or revoke.",
    hiddenForSelfService: true,
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.CLEARANCE_READ],
  },
  /* WP-14.S5 - loss and damage reports, and recurring maintenance plans for the equipment register. */
  {
    href: "/work/asset-reports",
    label: "Asset reports",
    description: "Equipment reported lost or damaged, and what became of it.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.WORK_ASSETS_READ],
  },
  {
    href: "/work/asset-schedules",
    label: "Maintenance plans",
    description: "Recurring maintenance for equipment, planned ahead with reminders.",
    hiddenForSelfService: true,
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.WORK_ASSETS_MANAGE],
  },
  /* WP-37.S1 - quality review of sampled work. Its own work-quality.read key; plan-gated by `work-management`. */
  {
    href: "/work/quality",
    label: "Quality",
    description: "Sampled work, review outcomes, and quality over reviewed samples.",
    hiddenForSelfService: true,
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.WORK_QUALITY_READ],
  },
  /* WP-37.S2 - incident and hazard reports, corrective actions and service feedback. Any employee may report; plan-gated by `work-management`. */
  {
    href: "/work/incidents",
    label: "Incidents",
    description: "Report an incident or hazard, and follow it through investigation and corrective action.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [
      PERMISSION_KEYS.WORK_INCIDENTS_REPORT,
      PERMISSION_KEYS.WORK_INCIDENTS_READ,
    ],
  },
  /* WP-36.S3 - duties, checklists and handovers reuse the work-items permissions - plan-gated by `work-management`. */
  {
    href: "/work/duties",
    label: "Duties",
    description: "Recurring duties, their checklists, and handovers between shifts.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.WORK_ITEMS_READ],
  },
  /* WP-09.S3 - the roster, open shifts and swaps. Its own roster.* keys; plan-gated by `work-management`. */
  {
    href: "/work/roster",
    label: "Roster",
    description: "Who works which shift, open shifts to claim, and shift swaps.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.ROSTER_READ],
  },
  /* WP-29.S1 - stakeholder digests reuse the work-items permissions - plan-gated by `work-management`. */
  {
    href: "/work/digests",
    label: "Digests",
    description: "Subscribe to digests, read them, and approve customer reports.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.WORK_ITEMS_READ],
  },
  /* WP-28.S3 - meetings and the decision register reuse the work-items permissions - plan-gated by `work-management`. */
  {
    href: "/work/meetings",
    label: "Meetings",
    description: "Meetings, their agenda and attendance, and the decisions taken in them.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.WORK_ITEMS_READ],
  },
  {
    href: "/work/decisions",
    label: "Decisions",
    description: "The decision register: what was decided, by whom, and the work that followed.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.WORK_ITEMS_READ],
  },
  /*
   * WP-30.S1/27 and WP-03.S4 - contribution evidence and daily updates. Plan-gated
   * by `work-management`, like work items (ADR-0032).
   */
  {
    href: "/work/contributions",
    label: "My Evidence",
    description: "Record what you did and see how it has been verified.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.CONTRIBUTIONS_READ],
  },
  {
    href: "/work/daily-update",
    label: "Daily Update",
    description: "Report the day: what was done, what is next, what blocks you.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.DAILY_UPDATES_READ],
  },
  {
    href: "/work/daily-updates",
    label: "Team Updates",
    description: "Daily updates from the people in your reach, and who is missing.",
    hiddenForSelfService: true,
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.DAILY_UPDATES_READ],
  },
  {
    href: "/work/contributions/review",
    label: "Evidence Review",
    description: "Verify, reject or dispute the evidence people have recorded.",
    hiddenForSelfService: true,
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.CONTRIBUTIONS_VERIFY],
  },
  /*
   * WP-15.S1 - utilization is work-management (Growth and Enterprise); labor cost and
   * rates are work-intelligence (Enterprise only) and need labor-rates.read, which
   * only HR, the CEO and the administrators hold (ADR-0032).
   */
  {
    href: "/work/utilization",
    label: "Utilization",
    description: "Capacity, recognised work, blocked time and missing evidence.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.WORK_ITEMS_READ],
  },
  {
    href: "/work/planning",
    label: "Project Planning",
    description: "Hours budget burn and the delivery forecast of a project.",
    hiddenForSelfService: true,
    requiredFeatureKey: FEATURE_KEYS.WORK_INTELLIGENCE,
    requiredAnyPermissions: [PERMISSION_KEYS.PROJECTS_READ],
  },
  /* ITEM-0258 - retainer terms (hours Growth and Enterprise) and skills. */
  {
    href: "/work/retainers",
    label: "Retainers",
    description: "Recurring retainer terms of a project and the hours consumed.",
    hiddenForSelfService: true,
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.PROJECTS_READ],
  },
  {
    href: "/work/skills",
    label: "Skills",
    description: "The skills people hold, with proficiency and verification.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.EMPLOYEES_READ],
  },
  {
    href: "/work/training",
    label: "Training",
    description: "Courses offered to you, versions and learning content.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.TRAINING_READ],
  },
  {
    href: "/work/training/assignments",
    label: "My Training",
    description: "Courses assigned to you, due dates and completion.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.TRAINING_READ],
  },
  {
    href: "/work/certifications",
    label: "Certifications",
    description: "Your certificates, renewals and expiry dates.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.CERTIFICATIONS_READ],
  },
  {
    href: "/work/qualifications",
    label: "Qualifications",
    description: "What each queue requires and whether you meet it.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.CERTIFICATIONS_READ],
  },
  {
    href: "/work/development",
    label: "Development",
    description: "Your development plans and internal opportunities.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.DEVELOPMENT_READ],
  },
  {
    href: "/work/competencies",
    label: "Competencies",
    description: "What each role expects, and where you stand.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.COMPETENCIES_READ],
  },
  {
    href: "/work/kpis",
    label: "KPI definitions",
    description: "The measures your organisation uses, and how each is computed.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.KPI_READ],
  },
  {
    href: "/work/kpi-assignments",
    label: "KPI assignments",
    description: "Who carries which measures, with weights, targets and dates.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.KPI_READ],
  },
  {
    href: "/work/kpi-measurement",
    label: "KPI measurement",
    description: "The evidence behind each measure, with its sources and what is not available.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.KPI_READ],
  },
  {
    href: "/work/labor-cost",
    label: "Labor Cost",
    description: "Confidential labor rates, project cost and margin.",
    hiddenForSelfService: true,
    requiredFeatureKey: FEATURE_KEYS.WORK_INTELLIGENCE,
    requiredAnyPermissions: [
      PERMISSION_KEYS.LABOR_RATES_READ,
      PERMISSION_KEYS.PROJECT_COSTS_READ,
    ],
  },
  {
    href: "/announcements",
    label: "Announcements",
    description: "Notices addressed to you and who has read them.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.ANNOUNCEMENTS_READ],
  },
  {
    href: "/policy-acknowledgements",
    label: "Policy acknowledgements",
    description: "Policies you are asked to read and acknowledge.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.POLICY_ACKNOWLEDGEMENTS_READ],
  },
  {
    href: "/service-catalog",
    label: "Service catalogue",
    description: "Ask for a service and follow your requests.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.SERVICE_CATALOG_READ],
  },
  {
    href: "/service-cases",
    label: "Service cases",
    description: "Follow your cases and work the queues you handle.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.SERVICE_CASES_READ],
  },
  {
    href: "/knowledge",
    label: "Knowledge base",
    description: "Search and read articles addressed to you.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.KNOWLEDGE_READ],
  },
  {
    href: "/surveys",
    label: "Surveys",
    description: "Answer surveys and pulse checks addressed to you.",
    requiredFeatureKey: FEATURE_KEYS.WORK_MANAGEMENT,
    requiredAnyPermissions: [PERMISSION_KEYS.SURVEYS_READ],
  },
  {
    href: "/approvals",
    label: "Approvals",
    description: "Approval requests, step progress, and audit history.",
    requiredAnyPermissions: [
      PERMISSION_KEYS.APPROVALS_READ,
      PERMISSION_KEYS.APPROVALS_READ_OWN,
      PERMISSION_KEYS.APPROVALS_READ_ASSIGNED,
      PERMISSION_KEYS.APPROVALS_READ_TEAM,
      PERMISSION_KEYS.APPROVALS_MANAGE,
    ],
  },
  {
    href: "/customers",
    label: "Customers",
    description: "Client accounts and related delivery projects.",
    requiredFeatureKey: FEATURE_KEYS.PROJECTS,
    requiresBusinessUnitScope: true,
    requiredAnyPermissions: [PERMISSION_KEYS.CUSTOMERS_READ],
  },
  {
    href: "/reports",
    label: "Reports & Analytics",
    description:
      "Period-scoped, comparative analysis across workforce, attendance, leave, hiring and desktop activity, with a report library and builder.",
    hiddenForSelfService: true,
    requiresBusinessUnitScope: true,
    /*
     * `reports.read` is the key that actually gates the workspace — the API
     * requires it on every `/reporting` handler, so without it every page in
     * here renders an access-denied state.
     *
     * The four keys beneath it are kept because this entry predates the
     * reporting module and some roles were provisioned against them; removing
     * them would take the sidebar entry away from those roles in the same
     * release that gave them somewhere better to go. They are additive: this is
     * `requiredAnyPermissions`, and the API still refuses a caller who reaches
     * the page without `reports.read`. Navigation visibility is a usability
     * affordance, never a security control.
     */
    requiredAnyPermissions: [
      PERMISSION_KEYS.REPORTS_READ,
      PERMISSION_KEYS.EMPLOYEES_READ_ALL,
      "reports.leave-requests.read",
      "reports.attendance.read",
      PERMISSION_KEYS.RECRUITMENT_READ,
    ],
  },
  /*
   * BUG-3830 — Claims had pages (list, detail, and since TASK-0036 create and
   * edit) but no sidebar entry, so nobody could reach them without typing the
   * URL. Not plan-gated: no feature key sells claims (tenant-features.ts).
   */
  {
    href: "/claims",
    label: "Claims",
    description: "Expense claims, line items, approvals and reimbursement.",
    requiredAnyPermissions: [PERMISSION_KEYS.CLAIMS_READ_ALL],
    ownScope: {
      href: "/me/claims",
      label: "My Claims",
      requiredAnyPermissions: [PERMISSION_KEYS.CLAIMS_READ_OWN],
    },
  },
  {
    href: "/payroll/cycles",
    label: "Payroll",
    description:
      "Payroll cycles, compensation setup, and draft payroll records.",
    hiddenForSelfService: true,
    requiredFeatureKey: FEATURE_KEYS.PAYROLL,
    requiresBusinessUnitScope: true,
    requiredAnyPermissions: [PERMISSION_KEYS.PAYROLL_READ],
  },
  {
    href: "/recruitment",
    label: "Recruitment",
    description: "Job openings, candidates, and pipeline tracking.",
    hiddenForSelfService: true,
    requiredFeatureKey: FEATURE_KEYS.RECRUITMENT,
    requiresBusinessUnitScope: true,
    requiredAnyPermissions: [PERMISSION_KEYS.RECRUITMENT_READ],
  },
  {
    href: "/onboarding",
    label: "Onboarding",
    description: "Template-driven new hire checklists and task progress.",
    hiddenForSelfService: true,
    requiredFeatureKey: FEATURE_KEYS.ONBOARDING,
    requiresBusinessUnitScope: true,
    requiredAnyPermissions: [PERMISSION_KEYS.ONBOARDING_READ],
  },
  {
    href: "/settings",
    label: "Settings",
    description: "Tenant configuration, feature toggles, and shared master data.",
    hiddenForSelfService: true,
    requiredAnyPermissions: [PERMISSION_KEYS.SETTINGS_READ],
  },
];

/**
 * A tenant's saved change to one entry, keyed by that entry's href.
 *
 * Only the properties a tenant actually changed are present; anything absent
 * keeps the code default, which is what lets a new module ship to every tenant
 * without a customization step.
 */
export type DashboardNavOverride = {
  itemKey: string;
  isHidden?: boolean;
  label?: string | null;
  sortOrder?: number | null;
  visibilityRules?: readonly VisibilityRule[] | null;
};

type ResolveVisibleDashboardNavItemsInput = {
  businessUnitAccess?: BusinessUnitAccessSummary | null;
  enabledFeatureKeys: string[] | null;
  isReportingManager: boolean;
  isSelfService: boolean;
  permissionKeys: string[];
  roleKeys?: string[];
  overrides?: readonly DashboardNavOverride[] | null;
  /*
   * Where the viewer sits in the organization, for the in-team /
   * in-department / in-business-unit style rules. Without it those operators
   * have nothing to match against and fail closed, which reads as "the rule
   * hides this from everyone" rather than "the app never told the rule who
   * the viewer is".
   */
  placement?: VisibilityPlacement | null;
  /*
   * Published custom modules the API resolved for this user (BUG-3494). They
   * join the catalog before overrides, so the Sidebar Designer governs them the
   * same way it governs product entries.
   */
  customModules?: readonly CustomModuleSummary[] | null;
};

/**
 * Every entry a tenant's sidebar can contain before overrides: the product list
 * plus published custom modules. The Sidebar Designer lists this same catalog,
 * so an entry it can order or hide is exactly an entry the sidebar can show.
 */
export function resolveDashboardNavCatalog(
  customModules?: readonly CustomModuleSummary[] | null,
): DashboardNavItem[] {
  return composeDashboardNavItems(
    dashboardNavItems,
    buildCustomModuleNavItems(customModules),
  );
}

/**
 * Lays a tenant's overrides over the code-defined list.
 *
 * Overrides never add entries: one naming an href the code no longer ships is
 * ignored, so removing a module from the product cannot leave a dead link in a
 * tenant's sidebar. Order falls back to the code order for anything the tenant
 * did not explicitly place, so a newly shipped entry lands in its intended slot
 * rather than at the top.
 */
export function applyDashboardNavOverrides(
  items: readonly DashboardNavItem[],
  overrides: readonly DashboardNavOverride[] | null | undefined,
): DashboardNavItem[] {
  if (!overrides?.length) return [...items];

  const byKey = new Map(overrides.map((entry) => [entry.itemKey, entry]));

  return items
    .map((item, codeIndex) => {
      const override = byKey.get(item.href);
      return { item, override, codeIndex };
    })
    .filter(({ override }) => !override?.isHidden)
    .sort((left, right) => {
      const leftOrder = left.override?.sortOrder;
      const rightOrder = right.override?.sortOrder;
      if (typeof leftOrder === "number" && typeof rightOrder === "number") {
        return leftOrder - rightOrder || left.codeIndex - right.codeIndex;
      }
      /* An explicitly placed entry outranks one left at its code position. */
      if (typeof leftOrder === "number") return -1;
      if (typeof rightOrder === "number") return 1;
      return left.codeIndex - right.codeIndex;
    })
    .map(({ item, override }) => {
      if (!override) return item;
      return {
        ...item,
        label: override.label?.trim() ? override.label.trim() : item.label,
        /*
         * Tenant rules replace the code rules rather than adding to them, so an
         * administrator can widen an entry the product shipped narrow. The
         * permission and feature checks below are untouched by this and remain
         * the real access boundary.
         */
        visibilityRules: override.visibilityRules?.length
          ? override.visibilityRules
          : item.visibilityRules,
      };
    });
}

const SELF_SCOPED_MANAGEMENT_KEYS: ReadonlySet<string> = new Set([
  "employees.update",
]);

export function resolveVisibleDashboardNavItems(
  input: ResolveVisibleDashboardNavItemsInput,
) {
  const privilegedRoleKeys = new Set<string>([
    ROLE_KEYS.GLOBAL_ADMIN,
    ROLE_KEYS.SYSTEM_ADMIN,
    ROLE_KEYS.SYSTEM_CUSTOMIZER,
  ]);
  const hasPrivilegedSidebar =
    !input.isSelfService &&
    (input.roleKeys ?? []).some((roleKey) => privilegedRoleKeys.has(roleKey));

  /*
   * "employees.update" is in the management list that defines a self-service
   * user, yet the Employee role holds it for editing their own profile, so
   * every seeded employee reads as "not self-service" and the entries marked
   * hiddenForSelfService (Work Queues, Team Updates, Evidence Review, ...)
   * showed in their sidebar. For those entries only, a user whose sole
   * management key is that self-scoped one is treated as self-service. Found
   * by the Flow R work journeys.
   */
  const holdsOnlySelfScopedManagement =
    !input.isReportingManager &&
    isSelfServiceUser(
      (input.permissionKeys ?? []).filter(
        (key) => !SELF_SCOPED_MANAGEMENT_KEYS.has(key),
      ),
    );

  const visibility = {
    principal: {
      roleKeys: input.roleKeys ?? [],
      permissionKeys: input.permissionKeys ?? [],
      ...input.placement,
      /*
       * Access-derived business units win over the employee record's single
       * placement: a manager spanning several units should match a rule about
       * any of them.
       */
      businessUnitIds:
        input.businessUnitAccess?.accessibleBusinessUnitIds ??
        input.placement?.businessUnitIds,
    },
  };

  const items = applyDashboardNavOverrides(
    resolveDashboardNavCatalog(input.customModules),
    input.overrides,
  );

  return items.flatMap((item) => {
    /*
     * Checked ahead of the privileged shortcut below: an explicit rule is a
     * deliberate instruction, and an admin bypass would make it unenforceable.
     */
    if (!isVisibleByRules(item, visibility)) {
      return [];
    }

    /*
     * Also ahead of the privileged shortcut, and for a stronger reason than the
     * rules above (BUG-1952). A plan entitlement is a commercial boundary, not a
     * permission: a tenant administrator legitimately bypasses their own
     * tenant's permission model and cannot bypass their own tenant's contract.
     * This shortcut used to sit above the check, which is why every Starter
     * tenant's administrator was offered Timesheets, Projects, Payroll,
     * Recruitment and Onboarding — five modules that plan does not sell.
     *
     * A null `enabledFeatureKeys` still allows, deliberately. It means the
     * availability fetch failed, so there is no server decision to mirror, and
     * blanking a whole sidebar on a transient error is a worse failure than
     * offering a link whose endpoint answers TENANT_FEATURE_NOT_ENTITLED. The
     * API is the boundary now; this is the convenience layered on top of it.
     */
    const hasRequiredFeature =
      !item.requiredFeatureKey ||
      !input.enabledFeatureKeys ||
      input.enabledFeatureKeys.includes(item.requiredFeatureKey);

    if (!hasRequiredFeature) {
      return [];
    }

    if (hasPrivilegedSidebar) {
      return [item];
    }

    if (item.href === "/") {
      const roles = input.roleKeys ?? [];
      if (roles.includes(ROLE_KEYS.CEO)) return [{ ...item, href: "/executive/dashboard", label: "Executive Dashboard" }];
      if (roles.includes(ROLE_KEYS.HR)) return [{ ...item, href: "/hr/dashboard", label: "HR Dashboard" }];
      if (roles.includes(ROLE_KEYS.MANAGER) || input.isReportingManager) return [{ ...item, href: "/manager/dashboard", label: "Manager Dashboard" }];
      if (input.isSelfService) return [{ ...item, href: "/me/dashboard", label: "My Dashboard" }];
    }

    if (
      item.requiresBusinessUnitScope &&
      (input.businessUnitAccess?.accessibleBusinessUnitIds.length ?? 0) === 0
    ) {
      return [];
    }

    if (item.ownScope) {
      const holdsAny = (keys: readonly string[]) =>
        keys.some((key) => input.permissionKeys.includes(key));
      if (!input.isSelfService && holdsAny(item.requiredAnyPermissions ?? [])) {
        return [item];
      }
      if (holdsAny(item.ownScope.requiredAnyPermissions)) {
        return [
          { ...item, href: item.ownScope.href, label: item.ownScope.label },
        ];
      }
      return [];
    }

    const isEmployeesItem = item.href === "/employees";

    if (isEmployeesItem) {
      const canReadEmployees =
        input.permissionKeys.includes(PERMISSION_KEYS.EMPLOYEES_READ) ||
        input.permissionKeys.includes(PERMISSION_KEYS.EMPLOYEES_READ_ALL) ||
        (input.roleKeys ?? []).includes(ROLE_KEYS.SYSTEM_ADMIN);

      if (input.isSelfService && !input.isReportingManager) {
        return [
          {
            ...item,
            href: item.selfServiceHref ?? "/my-profile",
            label: item.selfServiceLabel ?? "My Profile",
          },
        ];
      }

      if (input.isReportingManager || canReadEmployees) {
        return [item];
      }

      return [];
    }

    if (item.hiddenForSelfService && (input.isSelfService || holdsOnlySelfScopedManagement)) {
      return [];
    }

    const hasRequiredPermission =
      !item.requiredAnyPermissions?.length ||
      item.requiredAnyPermissions.some((permissionKey) =>
        input.permissionKeys.includes(permissionKey),
      );

    if (!hasRequiredPermission) {
      return [];
    }

    return [item];
  });
}
