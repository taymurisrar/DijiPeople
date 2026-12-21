import {
  canViewSettingsItem,
  flattenSettingsItems,
  type SettingsNavItem,
  type VisibleSettingsNavItem,
} from "./settings-navigation";
import { getSettingsAdapter } from "./settings-adapter-registry";
import { isSettingsItemEntitled } from "./settings-entitlements";

export type SettingsRuntimeAction =
  | "new"
  | "edit"
  | "delete"
  | "refresh"
  | "import"
  | "export"
  | "export-template"
  | "save"
  | "save-close"
  | "back";

export type SettingsRuntimeItem = SettingsNavItem & {
  category: string;
  categoryLabel: string;
  group: string;
  groupLabel: string;
  route: string;
  conciseRoute: string;
  legacyRoute: string;
  dataSource: { adapterKey: string; endpoint?: string };
  listView: { enabled: boolean; viewKey: string };
  form: { enabled: boolean; formKey: string };
  actions: readonly SettingsRuntimeAction[];
  transfer: { import: boolean; export: boolean; exportTemplate: boolean };
  timeline: boolean;
};

export type SettingsRuntimeGroup = {
  key: string;
  label: string;
  description: string;
  route: string;
  items: readonly SettingsRuntimeItem[];
};

export type SettingsRuntimeCategory = {
  key: string;
  label: string;
  description: string;
  route: string;
  groups: readonly SettingsRuntimeGroup[];
};

const categoryDefinitions = {
  "general-setup": [
    "General Setup",
    "Tenant identity, organization structure, defaults, and optional product modules.",
  ],
  regional: [
    "Regional Operations",
    "Payroll geography, countries, states, cities, currencies, and localization behavior.",
  ],
  "security-access": [
    "Security & Access",
    "Users, roles, permissions, teams, and access governance.",
  ],
  people: [
    "People Configuration",
    "Employee defaults, work configuration, attendance, leave, and documents.",
  ],
  /*
   * Its own category rather than a group under General Setup, where these eight
   * items were half of everything on the page. None of them is tenant identity,
   * organization structure or a product module — they are the plumbing that
   * carries attendance in from hardware, and they belong together under a name
   * that says so.
   */
  integrations: [
    "Integrations",
    "Attendance terminals, on-premise gateways, employee mapping, and installers.",
  ],
  payroll: [
    "Payroll & Finance",
    "Payroll, compensation, claims, tax, benefits, and accounting configuration.",
  ],
  approvals: [
    "Approvals & Workflows",
    "Reusable approval matrices, policies, delegation, and workflow routing.",
  ],
  notifications: [
    "Notifications & Communication",
    "Notification rules, providers, templates, and delivery history.",
  ],
  customization: [
    "Customization",
    "Packages, modules, fields, forms, views, and publishing.",
  ],
  appearance: [
    "Appearance & Experience",
    "Branding, theme, typography, density, and workspace presentation.",
  ],
  "audit-compliance": [
    "Audit & Compliance",
    "Change history, access evidence, retention, and compliance exports.",
  ],
} as const;

const itemPlacement: Record<
  string,
  readonly [keyof typeof categoryDefinitions, string, string]
> = {
  tenant: ["general-setup", "tenant", "Tenant & Company"],
  organizations: ["general-setup", "organization", "Organization Structure"],
  "business-units": ["general-setup", "organization", "Organization Structure"],
  departments: ["general-setup", "organization", "Organization Structure"],
  "organization-teams": [
    "general-setup",
    "organization",
    "Organization Structure",
  ],
  designations: ["people", "workforce", "Workforce Structure"],
  "employment-types": ["people", "workforce", "Workforce Structure"],
  locations: ["people", "work-management", "Work Management"],
  "work-calendars": ["people", "work-management", "Work Management"],
  "holiday-calendars": ["people", "work-management", "Work Management"],
  shifts: ["people", "work-management", "Work Management"],
  "work-schedules": ["people", "work-management", "Work Management"],
  "work-profiles": ["people", "work-management", "Work Management"],
  "daily-updates": ["people", "work-management", "Work Management"],
  "operations-alerts": ["people", "work-management", "Work Management"],
  attendance: ["people", "attendance", "Attendance & Time"],
  timesheets: ["people", "attendance", "Attendance & Time"],
  "employee-settings": ["people", "workforce", "Workforce Structure"],
  "employee-levels": ["people", "workforce", "Workforce Structure"],
  "document-categories": ["people", "documents", "Document Rules"],
  "document-types": ["people", "documents", "Document Rules"],
  documents: ["people", "documents", "Document Rules"],
  "leave-types": ["people", "leave", "Leave Configuration"],
  "leave-policies": ["people", "leave", "Leave Configuration"],
  "payroll-regions": ["regional", "payroll-geography", "Payroll Geography"],
  countries: ["regional", "geography", "Countries & States"],
  states: ["regional", "geography", "Countries & States"],
  cities: ["regional", "geography", "Countries & States"],
  timezones: ["regional", "localization", "Localization"],
  currencies: ["regional", "currency", "Currency"],
  "fiscal-years": ["regional", "business-calendar", "Business Calendar"],
  users: ["security-access", "identities", "Identity Management"],
  roles: ["security-access", "authorization", "Authorization"],
  permissions: ["security-access", "authorization", "Authorization"],
  "access-teams": ["security-access", "authorization", "Authorization"],
  "field-security": [
    "security-access",
    "security-governance",
    "Security Governance",
  ],
  "password-login-policies": [
    "security-access",
    "security-governance",
    "Security Governance",
  ],
  "login-history": [
    "security-access",
    "security-governance",
    "Security Governance",
  ],
  "access-center": ["security-access", "authorization", "Authorization"],
  "approval-matrices": ["approvals", "routing", "Approval Routing"],
  "delegation-rules": ["approvals", "routing", "Approval Routing"],
  "escalation-rules": ["approvals", "routing", "Approval Routing"],
  "workflow-templates": ["approvals", "templates", "Workflow Templates"],
  "policy-engine": ["approvals", "policies", "Policy Engine"],
  "payroll-periods": ["payroll", "cycles", "Payroll Cycles"],
  "pay-components": ["payroll", "configuration", "Payroll Configuration"],
  "claim-types": ["payroll", "configuration", "Payroll Configuration"],
  "travel-allowance-policies": [
    "payroll",
    "configuration",
    "Payroll Configuration",
  ],
  "time-payroll-policies": [
    "payroll",
    "configuration",
    "Payroll Configuration",
  ],
  "overtime-policies": ["payroll", "configuration", "Payroll Configuration"],
  "tax-rules": ["payroll", "configuration", "Payroll Configuration"],
  "employee-tax-profiles": [
    "payroll",
    "configuration",
    "Payroll Configuration",
  ],
  "gl-accounts": ["payroll", "configuration", "Payroll Configuration"],
  "posting-rules": ["payroll", "configuration", "Payroll Configuration"],
  "payroll-settings": ["payroll", "configuration", "Payroll Configuration"],
  "salary-package-rules": ["payroll", "configuration", "Payroll Configuration"],
  "benefit-policies": ["payroll", "benefits", "Benefit Plans"],
  "loan-policies": ["payroll", "loans", "Loan Plans"],
  banks: ["payroll", "banking", "Banking"],
  "payroll-banks": ["payroll", "banking", "Banking"],
  "employer-bank-accounts": ["payroll", "banking", "Banking"],
  /*
   * Moved out of Payroll & Finance, where it was the only item in an
   * "Operations and Governance" group. It reads generic document templating
   * from the settings runtime and has no payroll dependency, so leaving it
   * there would have taken document templating away from every plan that buys
   * Documents but not Payroll once entitlements gate the IA. ADR-0031-D.
   */
  "document-templates": ["people", "documents", "Document Rules"],
  notifications: ["notifications", "rules", "Notification Rules"],
  "notification-email-templates": ["notifications", "templates", "Templates"],
  "notification-email-providers": ["notifications", "providers", "Providers"],
  // ITEM-0182: one name for the logs screen — see settings-navigation.ts.
  "notification-email-logs": ["notifications", "delivery", "Delivery Logs"],
  branding: ["appearance", "branding", "Branding & Theme"],
  "system-preferences": ["appearance", "experience", "Workspace Experience"],
  "audit-logs": ["audit-compliance", "history", "Audit History"],
  "retention-rules": [
    "audit-compliance",
    "retention",
    "Retention & Compliance",
  ],
  "data-access-history": ["audit-compliance", "history", "Audit History"],
  "compliance-exports": [
    "audit-compliance",
    "retention",
    "Retention & Compliance",
  ],
  tables: ["customization", "metadata", "Runtime Metadata"],
  fields: ["customization", "metadata", "Runtime Metadata"],
  forms: ["customization", "designers", "Designers"],
  views: ["customization", "designers", "Designers"],
  "action-bars": ["customization", "components", "Runtime Components"],
  widgets: ["customization", "components", "Runtime Components"],
  rules: ["customization", "components", "Runtime Components"],
  packages: ["customization", "packages", "Packages"],
  "publish-center": ["customization", "publishing", "Publishing"],
  features: ["general-setup", "modules", "Apps & Modules"],
  "industry-setup": ["general-setup", "modules", "Apps & Modules"],
  /*
   * Placed, where it used to fall through to `defaultPlacement` and land in
   * Payroll & Finance > Payroll Configuration.
   *
   * That was already wrong — the tenant's own plan, price and invoices are not
   * payroll configuration — and entitlement gating turned it into a visible
   * defect: with every real payroll page hidden on a plan without payroll, a
   * "Payroll & Finance" tile would have survived on Starter holding nothing but
   * Subscription. Gating the category instead of the item would have been worse
   * still, hiding a tenant's billing page behind the capability they would go
   * there to buy.
   *
   * It goes into an EXISTING group rather than a new one. A first pass invented
   * a "Plan & Billing" group to hold it, which is the shape this tree should not
   * grow: a group created so something can sit on one side of an entitlement
   * boundary. Restriction belongs on the item. The group layer should say what a
   * page *is*, not what a plan includes — otherwise the information architecture
   * slowly becomes a copy of the price list, and every new capability adds a
   * container.
   *
   * Apps & Modules rather than Tenant & Company, and for a mechanical reason as
   * well as a semantic one. Semantically this is where a tenant sees which
   * capabilities it has, so the page that says which plan grants them belongs
   * beside them. Mechanically, the `tenant` group key equals the `tenant` item
   * key: item resolution wins at `/settings/general-setup/tenant`, so that
   * group's own landing is unreachable. That was harmless while the group held
   * one page and would have hidden Subscription the moment it held two — the
   * collision the note above `attendance-integrations-overview` warns about,
   * met from the other direction.
   */
  subscription: ["general-setup", "modules", "Apps & Modules"],
  recruitment: ["general-setup", "modules", "Apps & Modules"],
  "desktop-agent": ["general-setup", "modules", "Apps & Modules"],
  /*
   * Group keys here are deliberately not equal to any item key in this category.
   * A group whose key matches an item's route key resolves to the same two
   * segment URL as that item, and `[category]/[settingGroup]` resolves items
   * before groups — so the group's own landing page would redirect into one of
   * its children and never be reachable.
   */
  "attendance-integrations-overview": [
    "integrations",
    "attendance-capture",
    "Attendance Capture",
  ],
  "attendance-integrations": [
    "integrations",
    "attendance-capture",
    "Attendance Capture",
  ],
  "attendance-devices": [
    "integrations",
    "attendance-capture",
    "Attendance Capture",
  ],
  "attendance-employee-mapping": [
    "integrations",
    "attendance-capture",
    "Attendance Capture",
  ],
  "attendance-provisioning": [
    "integrations",
    "attendance-capture",
    "Attendance Capture",
  ],
  "attendance-sync-history": [
    "integrations",
    "attendance-capture",
    "Attendance Capture",
  ],
  // The on-premise side: what runs inside the customer network, and how to get it.
  "attendance-gateways": [
    "integrations",
    "on-premise",
    "Gateways & Installers",
  ],
  "apps-downloads": ["integrations", "on-premise", "Gateways & Installers"],
};

const routeKeys: Record<string, string> = {
  tenant: "tenant-profile",
  "organization-teams": "teams",
  // Without this the nav links to /people/documents/categories while the item
  // is keyed document-categories, so the route resolver returns not-found.
  "document-categories": "categories",
  "document-types": "types",
  locations: "work-sites",
  "holiday-calendars": "holiday-calendars",
  "payroll-settings": "payroll-settings",
  "payroll-banks": "banks",
  "notification-email-templates": "templates",
  "notification-email-providers": "providers",
  "notification-email-logs": "delivery-logs",
  "audit-logs": "audit-events",
  tables: "modules",
  notifications: "rules",
  documents: "documents",
};

const implementationRoutes: Record<string, string> = {
  "work-profiles": "/settings/work-profiles",
  "industry-setup": "/settings/industry-setup",
  "daily-updates": "/settings/daily-updates",
  "operations-alerts": "/settings/operations-alerts",
  "payroll-settings": "/settings/payroll/configuration/payroll-settings",
  notifications: "/settings/notifications/rules",
  /*
   * The subscription screen is purpose-built — plan, price, Stripe actions,
   * invoices — and lives at its own route with an overview, a plans picker and
   * a billing history beneath it. Its landing card pointed at the derived
   * runtime route instead, which renders the generic list adapter rather than
   * that screen.
   */
  subscription: "/settings/subscription",
  // Purpose-built pages, so the runtime's derived category/group route does not
  // describe them. These are the URLs that actually answer.
  "attendance-integrations-overview": "/settings/integrations/attendance",
  "attendance-integrations":
    "/settings/integrations/attendance/integrations",
  "attendance-devices": "/settings/integrations/attendance/devices",
  "attendance-employee-mapping": "/settings/integrations/attendance/mapping",
  "attendance-provisioning": "/settings/integrations/attendance/provisioning",
  "attendance-gateways": "/settings/integrations/attendance/gateways",
  "attendance-sync-history": "/settings/integrations/attendance/sync-history",
  "apps-downloads": "/settings/apps",
};

const timelineItems = new Set([
  "users",
  "roles",
  "approval-matrices",
  "audit-logs",
]);

function defaultPlacement(item: {
  key: string;
  groupKey: string;
  groupLabel: string;
}) {
  if (item.groupKey === "payroll")
    return ["payroll", "configuration", "Payroll Configuration"] as const;
  if (item.groupKey === "customization")
    return ["customization", "metadata", "Runtime Metadata"] as const;
  if (item.groupKey === "appearance")
    return ["appearance", "experience", "Workspace Experience"] as const;
  if (item.groupKey === "audit")
    return ["audit-compliance", "history", "Audit History"] as const;
  return ["general-setup", item.groupKey, item.groupLabel] as const;
}

const supplementalSettingsItems = [
  supplementalItem(
    "employment-types",
    "Employment Types",
    "Configure payroll, leave, overtime, benefit, and probation defaults by employment type.",
    "briefcase-business",
    ["settings.read", "employment-types.read"],
  ),
  supplementalItem(
    "document-categories",
    "Document Categories",
    "Manage reusable document categories used by upload, expiry, verification, and retention rules.",
    "folder-open",
    ["settings.read", "documents.read"],
  ),
  supplementalItem(
    "countries",
    "Countries",
    "Maintain the country catalog used by regional and employee configuration.",
    "globe-2",
  ),
  supplementalItem(
    "states",
    "States / Provinces",
    "Maintain administrative divisions under each country.",
    "map-pinned",
  ),
  supplementalItem(
    "cities",
    "Cities",
    "Maintain city reference data under countries and states.",
    "map-pinned",
  ),
  supplementalItem(
    "timezones",
    "Timezones",
    "Review supported tenant and work-location timezones.",
    "clock-3",
  ),
  supplementalItem(
    "currencies",
    "Currencies",
    "Review supported payroll and reporting currencies.",
    "banknote",
  ),
  supplementalItem(
    "fiscal-years",
    "Fiscal Years",
    "Configure effective fiscal-year boundaries.",
    "calendar-days",
  ),
  supplementalItem(
    "payroll-periods",
    "Payroll Periods",
    "Manage payroll processing periods and cutoff dates.",
    "calendar-days",
  ),
  supplementalItem(
    "salary-package-rules",
    "Compensation Packages",
    "Configure reusable compensation components, eligibility and defaults.",
    "wallet",
  ),
  supplementalItem(
    "work-schedules",
    "Work Schedules",
    "Configure effective weekly Shift patterns and off days.",
    "calendar-clock",
  ),
  supplementalItem(
    "benefit-policies",
    "Benefit Plans",
    "Configure eligibility, payroll, tax, visibility, renewal, and approval behavior.",
    "badge-check",
    ["benefits.read", "benefits.manage"],
  ),
  supplementalItem(
    "loan-policies",
    "Loan Plans",
    "Configure loan limits, installments, interest, and settlement behavior.",
    "landmark",
    ["loans.read-all", "loans.create"],
  ),
  supplementalItem(
    "document-templates",
    "Payroll Document Templates",
    "Configure reusable payslip and tax-statement templates.",
    "file-cog",
    ["payroll.settings.read", "payroll.settings.update"],
  ),
  supplementalItem(
    "delegation-rules",
    "Delegation Rules",
    "Configure effective-dated approval delegation.",
    "user-cog",
  ),
  supplementalItem(
    "escalation-rules",
    "Escalation Rules",
    "Configure workflow escalation thresholds and targets.",
    "workflow",
  ),
  supplementalItem(
    "workflow-templates",
    "Workflows",
    "Send email automatically when an event happens, scoped to a module and to any part of the organization.",
    "file-cog",
  ),
  supplementalItem(
    "retention-rules",
    "Retention Rules",
    "Configure effective retention and archival policies.",
    "history",
  ),
  supplementalItem(
    "fields",
    "Fields",
    "Design reusable module field metadata.",
    "columns-3",
    ["customization.columns.read", "customization.read"],
  ),
  supplementalItem(
    "forms",
    "Forms",
    "Design module forms and layouts.",
    "form-input",
    ["customization.forms.read", "customization.read"],
  ),
  supplementalItem(
    "views",
    "Views",
    "Design module list views and filters.",
    "layout-grid",
    ["customization.views.read", "customization.read"],
  ),
  supplementalItem(
    "action-bars",
    "Action Bars",
    "Manage runtime Action Bar metadata.",
    "list-tree",
    ["customization.read"],
  ),
  supplementalItem(
    "widgets",
    "Widgets",
    "Manage supported runtime Widget metadata.",
    "app-window",
    ["customization.read"],
  ),
  supplementalItem(
    "data-access-history",
    "Data Access History",
    "Review audited access to protected records.",
    "shield",
  ),
  supplementalItem(
    "compliance-exports",
    "Compliance Exports",
    "Prepare governed compliance export packages.",
    "file-stack",
  ),
] as const;

const primarySettingsItems = flattenSettingsItems().filter(
  (item) => item.key !== "access-center",
);
const primarySettingsItemKeys = new Set(
  primarySettingsItems.map((item) => item.key),
);

export const settingsRuntimeItems: readonly SettingsRuntimeItem[] = [
  ...primarySettingsItems,
  ...supplementalSettingsItems.filter(
    (item) => !primarySettingsItemKeys.has(item.key),
  ),
].map((item) => {
  const [category, group, groupLabel] =
    itemPlacement[item.key] ?? defaultPlacement(item);
  const [categoryLabel] = categoryDefinitions[category];
  const itemRouteKey = routeKeys[item.key] ?? item.key;
  const conciseRoute = `/settings/${category}/${itemRouteKey}`;
  /*
   * When the group and the item share a key the three segment form doubles it
   * (".../templates/templates"), which collides with that group's record detail
   * route and renders not-found. The concise form is the real page.
   */
  const derivedRoute =
    group === itemRouteKey
      ? conciseRoute
      : `/settings/${category}/${group}/${itemRouteKey}`;
  /*
   * A purpose-built page wins over the derived one.
   *
   * The derived route describes where the GENERIC runtime would serve an item
   * from its adapter. Items in DEDICATED_PAGE_KEYS have no adapter — they are
   * answered by a real page at a different URL — so linking them to the derived
   * route sent every attendance integration link to a runtime list with nothing
   * behind it. Landing cards and navigation both render `route`, which is why
   * having the real URL only in `legacyRoute` made those links go nowhere.
   */
  const route = implementationRoutes[item.key] ?? derivedRoute;
  const adapter = getSettingsAdapter(item.key);
  const isReadOnly = adapter?.mode === "read-only";
  const isSpecialized = adapter?.mode === "specialized";
  const transfer = adapter?.transfer ?? {
    import: false,
    export: false,
    exportTemplate: false,
  };
  const supportsCreate = adapter?.routes.create ?? false;
  const supportsEdit = adapter?.routes.edit ?? false;
  const supportsDelete =
    adapter?.mode === "crud" &&
    adapter.softDelete &&
    Boolean(adapter.spec.permissions?.delete);

  return {
    ...item,
    category,
    categoryLabel,
    group,
    groupLabel,
    route,
    conciseRoute,
    legacyRoute: implementationRoutes[item.key] ?? item.href,
    dataSource: {
      adapterKey: adapter?.spec.moduleKey ?? `settings.${item.key}`,
      endpoint: adapter?.serverApiPath,
    },
    listView: {
      enabled: adapter?.mode !== "record",
      viewKey: `${item.key}.active`,
    },
    form: { enabled: !isSpecialized, formKey: `${item.key}.main` },
    actions: [
      ...(supportsCreate ? (["new"] as const) : []),
      ...(supportsEdit ? (["edit"] as const) : []),
      ...(supportsDelete ? (["delete"] as const) : []),
      "refresh",
      ...(transfer.import ? (["import"] as const) : []),
      ...(transfer.export ? (["export"] as const) : []),
      ...(transfer.exportTemplate ? (["export-template"] as const) : []),
      ...(!isReadOnly && !isSpecialized && supportsEdit
        ? (["save", "save-close"] as const)
        : []),
      "back",
    ],
    transfer,
    timeline: adapter?.timeline ?? timelineItems.has(item.key),
  };
});

/*
 * Items served by a purpose-built page rather than the generic runtime. They
 * still belong in the information architecture so they appear in the settings
 * navigation and search, but a generic name/code/JSON adapter would be dead
 * code sitting behind a URL that a real page already answers.
 *
 * Adding a key here is a promise that a physical route exists for it.
 */
export const DEDICATED_PAGE_KEYS = new Set<string>([
  "workflow-templates",
  // Versioned definitions, publish and time-effective assignments are not
  // record CRUD (ADR-0030); the page lives at /settings/work-profiles.
  "work-profiles",
  // The daily update policy is one record, not a list; it has its own page.
  "daily-updates",
  // A guided preview-then-apply wizard, not record CRUD (DP-MASTER/WP-25.S1).
  "industry-setup",
  // Five thresholds on one screen, saved through the tenant settings update.
  "operations-alerts",
  /*
   * Attendance integrations. These are purpose-built pages: an integration is
   * set up through a connector-driven wizard and carries lifecycle actions and
   * a readiness panel, none of which the generic name/code/JSON adapter can
   * express. Both routes exist under settings/integrations/attendance.
   */
  "attendance-integrations-overview",
  "attendance-integrations",
  "attendance-devices",
  "attendance-employee-mapping",
  "attendance-provisioning",
  "attendance-gateways",
  "attendance-sync-history",
  "apps-downloads",
]);

const missingAdapterKeys = settingsRuntimeItems
  .filter(
    (item) => !getSettingsAdapter(item.key) && !DEDICATED_PAGE_KEYS.has(item.key),
  )
  .map((item) => item.key);
if (missingAdapterKeys.length) {
  throw new Error(
    `Settings IA items missing runtime adapters: ${missingAdapterKeys.join(", ")}`,
  );
}

function supplementalItem(
  key: string,
  label: string,
  description: string,
  icon: string,
  requiredAnyPermissions: readonly string[] = ["settings.read"],
): VisibleSettingsNavItem {
  return {
    key,
    href: `/settings/${key}`,
    label,
    description,
    icon,
    keywords: [label.toLowerCase(), key],
    requiredAnyPermissions,
    groupKey: "runtime",
    groupLabel: "Settings Runtime",
    groupSummary: "Metadata-backed settings.",
  };
}

export const settingsRuntimeCategories: readonly SettingsRuntimeCategory[] =
  Object.entries(categoryDefinitions).map(
    ([categoryKey, [label, description]]) => {
      const categoryItems = settingsRuntimeItems.filter(
        (item) => item.category === categoryKey,
      );
      const groupKeys = [...new Set(categoryItems.map((item) => item.group))];
      return {
        key: categoryKey,
        label,
        description,
        route: `/settings/${categoryKey}`,
        groups: groupKeys.map((groupKey) => ({
          key: groupKey,
          label:
            categoryItems.find((item) => item.group === groupKey)?.groupLabel ??
            groupKey,
          description: `Manage ${categoryItems
            .filter((item) => item.group === groupKey)
            .map((item) => item.label)
            .join(", ")}.`,
          route: `/settings/${categoryKey}/${groupKey}`,
          items: categoryItems.filter((item) => item.group === groupKey),
        })),
      };
    },
  );

/*
 * Categories whose group layer carries no information, computed from content.
 *
 * Twenty-one of the tree's forty-one groups hold exactly one page. Where that is
 * true of *every* group in a category, the group layer is pure overhead: the
 * reader gets a card and a click per page, and the workspace tile advertises a
 * group count that is really a page count wearing a different label.
 * Notifications & Communication is four groups for four pages; Appearance &
 * Experience is two for two.
 *
 * Derived rather than listed, so a category that grows a second page in any
 * group stops being flat on its own, and one that shrinks becomes flat without
 * anybody remembering to update a set.
 *
 * ## What this deliberately does NOT do
 *
 * It does not move a page, rename a group or change a single URL. Routes are
 * derived from `category/group/item`, so regrouping would break every existing
 * link, bookmark and documentation reference to those pages. The group layer
 * stays exactly where it is in the data and in the routing; only the category
 * landing and the settings nav stop drawing a container around one page.
 *
 * Computed from the full static tree, not from what a plan resolves to, so the
 * layout of a category does not change when a tenant upgrades.
 */
const FLAT_CATEGORY_KEYS: ReadonlySet<string> = new Set(
  settingsRuntimeCategories
    .filter(
      (category) =>
        category.groups.length > 1 &&
        category.groups.every((group) => group.items.length === 1),
    )
    .map((category) => category.key),
);

export function isFlatSettingsCategory(categoryKey: string) {
  return FLAT_CATEGORY_KEYS.has(categoryKey);
}

/**
 * How many configuration pages a category holds, for the workspace tile.
 *
 * The tile used to print a group count, which counts containers rather than
 * content — "4 groups" for four pages in Notifications — and which now moves
 * with the plan as groups collapse, so the same tenant saw a different number
 * before and after an upgrade for reasons unrelated to how much was in there.
 */
export function countSettingsPages(category: {
  groups: readonly { items: readonly unknown[] }[];
}) {
  return category.groups.reduce((total, group) => total + group.items.length, 0);
}

export function getSettingsRuntimeCategory(key: string) {
  return (
    settingsRuntimeCategories.find((category) => category.key === key) ?? null
  );
}

export function getSettingsRuntimeGroup(categoryKey: string, groupKey: string) {
  return (
    getSettingsRuntimeCategory(categoryKey)?.groups.find(
      (group) => group.key === groupKey,
    ) ?? null
  );
}

export function getSettingsRuntimeItem(categoryKey: string, itemKey: string) {
  const resolvedItemKey =
    categoryKey === "regional" && itemKey === "regions" ? "states" : itemKey;
  return (
    settingsRuntimeItems.find(
      (item) =>
        item.category === categoryKey &&
        (item.key === resolvedItemKey ||
          routeKeys[item.key] === resolvedItemKey),
    ) ?? null
  );
}

export function getSettingsRuntimeItemByPath(pathname: string) {
  const normalized = pathname.split(/[?#]/)[0]?.replace(/\/+$/, "") || "/";
  const candidates = [...settingsRuntimeItems].sort(
    (a, b) =>
      Math.max(b.route.length, b.conciseRoute.length, b.legacyRoute.length) -
      Math.max(a.route.length, a.conciseRoute.length, a.legacyRoute.length),
  );
  const exact = candidates.find(
    (item) =>
      normalized === item.route ||
      normalized === item.conciseRoute ||
      normalized === item.legacyRoute,
  );
  if (exact) return exact;
  return (
    candidates.find(
      (item) =>
        normalized.startsWith(`${item.route}/`) ||
        normalized.startsWith(`${item.conciseRoute}/`) ||
        normalized.startsWith(`${item.legacyRoute}/`),
    ) ?? null
  );
}

/**
 * Raised when the settings IA is asked to resolve without knowing what the
 * tenant's plan includes.
 *
 * This is thrown rather than defaulted, and that is the whole point. The
 * sidebar's equivalent check treats an unresolved entitlement set as
 * allow-everything (`navigation.ts`), which is how a Starter tenant came to be
 * offered five modules it had not bought whenever the availability call
 * hiccuped. Settings fails closed instead: the caller catches this and renders
 * an error state that says entitlements could not be read, so a transient
 * failure looks like a transient failure rather than like a free upgrade.
 */
export class SettingsEntitlementsUnavailableError extends Error {
  constructor() {
    super(
      "Settings cannot be resolved without the tenant's plan entitlements.",
    );
    this.name = "SettingsEntitlementsUnavailableError";
  }
}

/**
 * The settings categories, groups and items this user may see on this plan.
 *
 * Three independent filters, applied to every item:
 *
 * 1. **Permissions and roles** — may this user configure it. Unchanged.
 * 2. **Visibility rules** — the declarative per-item rules. Unchanged.
 * 3. **Plan entitlement** — did this tenant buy the capability at all. New.
 *
 * The third is orthogonal to the first two and no role escapes it: a
 * `global-admin` on Starter does not see Payroll settings, because the tenant
 * did not buy payroll and no amount of authority inside the tenant changes what
 * the tenant purchased.
 *
 * Empty groups and then empty categories collapse, which is the mechanism the
 * permission filter has always used. That is why a category tile disappears
 * without any category-level rule: Payroll & Finance vanishes because all
 * eighteen of its items did.
 *
 * @throws {SettingsEntitlementsUnavailableError} when `enabledFeatureKeys` is
 * null — meaning the availability call failed, not that the plan includes
 * nothing.
 */
export function resolveVisibleSettingsRuntime(
  permissionKeys: readonly string[],
  roleKeys: readonly string[],
  enabledFeatureKeys: readonly string[] | null,
) {
  if (enabledFeatureKeys === null) {
    throw new SettingsEntitlementsUnavailableError();
  }

  return settingsRuntimeCategories
    .map((category) => ({
      ...category,
      groups: category.groups
        .map((group) => ({
          ...group,
          items: group.items.filter(
            (item) =>
              canViewSettingsItem(permissionKeys, roleKeys, item) &&
              isSettingsItemEntitled(item.key, enabledFeatureKeys),
          ),
        }))
        .filter((group) => group.items.length > 0),
    }))
    .filter((category) => category.groups.length > 0);
}
