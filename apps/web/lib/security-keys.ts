export const ROLE_KEYS = {
  GLOBAL_ADMIN: "global-admin",
  SYSTEM_ADMIN: "system-admin",
  SYSTEM_CUSTOMIZER: "system-customizer",
  CEO: "ceo",
  MANAGER: "manager",
  HR: "hr",
  RECRUITER: "recruiter",
  PAYROLL_MANAGER: "payroll-manager",
  EMPLOYEE: "employee",
} as const;

export const PERMISSION_KEYS = {
  DASHBOARD_VIEW: "dashboard.view",

  SETTINGS_READ: "settings.read",
  SETTINGS_UPDATE: "settings.update",

  TENANT_SETTINGS_MANAGE: "tenant.settings.manage",
  BRANDING_MANAGE: "branding.manage",
  BILLING_VIEW: "billing.view",
  INTEGRATIONS_MANAGE: "integrations.manage",
  INTEGRATIONS_READ: "integrations.read",
  ATTENDANCE_DEVICES_READ: "attendanceDevices.read",
  ATTENDANCE_DEVICES_MANAGE: "attendanceDevices.manage",
  ATTENDANCE_MAPPINGS_READ: "attendanceMappings.read",
  ATTENDANCE_MAPPINGS_MANAGE: "attendanceMappings.manage",
  ATTENDANCE_PROVISIONING_READ: "attendanceProvisioning.read",
  ATTENDANCE_PROVISIONING_MANAGE: "attendanceProvisioning.manage",
  GATEWAYS_READ: "gateways.read",
  GATEWAYS_MANAGE: "gateways.manage",
  APP_DOWNLOADS_READ: "appDownloads.read",
  APP_DOWNLOADS_MANAGE: "appDownloads.manage",
  // Reviewing captured DLP content (clipboard/screenshots). Cosmetic gating only;
  // the API is the authority (TASK-0020).
  DLP_REVIEW: "dlp.review",
  API_TOKENS_MANAGE: "api-tokens.manage",
  AUDIT_VIEW: "audit.view",
  AUDIT_READ: "audit.read",
  SUPPORT_IMPERSONATE: "support.impersonate",
  REPORTS_EXPORT: "reports.export",

  /*
   * Reports & Analytics. Copied verbatim from the API's
   * `common/constants/permissions.ts` — this file is a hand-maintained mirror
   * and there is no generator, so a typo here is a control silently hidden from
   * everyone rather than an error anybody sees.
   *
   * `REPORTS_READ` gates the workspace itself and is deliberately separate from
   * the permissions on the data it reports on: which *rows* come back is
   * decided by the owning module's entity — `employees` for workforce,
   * `attendance` for attendance — so holding this key never widens what someone
   * can see, only where they can see it.
   */
  REPORTS_READ: "reports.read",
  REPORTS_CREATE: "reports.create",
  REPORTS_WRITE: "reports.write",
  REPORTS_DELETE: "reports.delete",

  /*
   * Desktop agent telemetry. `READ_OWN` is a person's own activity; the other
   * two are the aggregate and device-health views. The metrics behind all three
   * are suppressed server-side below a population threshold regardless of which
   * one a caller holds — the permission decides whether you may ask, not
   * whether the answer would identify somebody.
   */
  DESKTOP_ANALYTICS_READ: "desktop-analytics.read",

  INBOX_READ: "inbox.read",
  INBOX_MARK_READ: "inbox.markRead",
  INBOX_DISMISS: "inbox.dismiss",
  INBOX_ARCHIVE: "inbox.archive",
  INBOX_BULK_UPDATE: "inbox.bulkUpdate",
  NOTIFICATION_TEMPLATES_MANAGE: "notification.templates.manage",
  NOTIFICATIONS_READ: "notifications.read",
  NOTIFICATIONS_MANAGE: "notifications.manage",
  NOTIFICATIONS_MANAGE_RULES: "notifications.manageRules",
  NOTIFICATIONS_MANAGE_TEMPLATES: "notifications.manageTemplates",
  NOTIFICATION_TEMPLATES_READ: "notification.templates.read",
  NOTIFICATION_PROVIDERS_READ: "notification.providers.read",
  NOTIFICATION_PROVIDERS_MANAGE: "notification.providers.manage",
  NOTIFICATION_LOGS_READ: "notification.logs.read",
  NOTIFICATION_LOGS_RETRY: "notification.logs.retry",
  NOTIFICATION_DIAGNOSTICS_READ: "notification.diagnostics.read",
  APPROVALS_READ: "approvals.read",
  APPROVALS_READ_OWN: "approvals.readOwn",
  APPROVALS_READ_ASSIGNED: "approvals.readAssigned",
  APPROVALS_READ_TEAM: "approvals.readTeam",
  APPROVALS_MANAGE: "approvals.manage",
  SLA_READ: "sla.read",
  SLA_MANAGE: "sla.manage",
  ORGANIZATION_MANAGE: "organization.manage",
  ROLES_MANAGE: "roles.manage",

  EMPLOYEES_READ: "employees.read",
  EMPLOYEES_READ_ALL: "employees.read.all",
  EMPLOYEES_CREATE: "employees.create",
  EMPLOYEES_UPDATE: "employees.update",
  EMPLOYEES_TERMINATE: "employees.terminate",
  EMPLOYEES_EXPORT: "employees.export",

  HIERARCHY_READ: "hierarchy.read",
  HIERARCHY_UPDATE: "hierarchy.update",

  EMPLOYEE_LEVELS_READ: "employee-levels.read",
  EMPLOYEE_LEVELS_MANAGE: "employee-levels.manage",

  DEPARTMENTS_READ: "departments.read",
  DESIGNATIONS_READ: "designations.read",
  LOCATIONS_READ: "locations.read",

  USERS_READ: "users.read",
  USERS_CREATE: "users.create",
  USERS_UPDATE: "users.update",
  USERS_DELETE: "users.delete",
  USERS_ASSIGN_ROLES: "users.assign-roles",

  ROLES_READ: "roles.read",
  ROLES_CREATE: "roles.create",
  ROLES_UPDATE: "roles.update",
  ROLES_ASSIGN_PERMISSIONS: "roles.assign-permissions",

  PERMISSIONS_READ: "permissions.read",

  TEAMS_READ: "teams.read",
  TEAMS_CREATE: "teams.create",
  TEAMS_UPDATE: "teams.update",
  TEAMS_DELETE: "teams.delete",
  TEAMS_MEMBERS_MANAGE: "teams.members.manage",

  LEAVE_REQUESTS_READ: "leave-requests.read",
  LEAVE_REQUESTS_CREATE: "leave-requests.create",
  LEAVE_REQUESTS_APPROVE: "leave-requests.approve",
  LEAVE_REQUESTS_REJECT: "leave-requests.reject",
  LEAVES_READ: "leaves.read",
  LEAVE_TYPES_READ: "leave-types.read",
  LEAVE_TYPES_CREATE: "leave-types.create",
  LEAVE_TYPES_UPDATE: "leave-types.update",
  LEAVE_POLICIES_READ: "leave-policies.read",
  LEAVE_POLICIES_CREATE: "leave-policies.create",
  LEAVE_POLICIES_UPDATE: "leave-policies.update",
  LEAVE_POLICY_ASSIGNMENTS_READ: "leave-policy-assignments.read",
  LEAVE_POLICY_ASSIGNMENTS_CREATE: "leave-policy-assignments.create",
  LEAVE_POLICY_ASSIGNMENTS_UPDATE: "leave-policy-assignments.update",
  LEAVE_POLICY_ASSIGNMENTS_DELETE: "leave-policy-assignments.delete",
  APPROVAL_MATRICES_READ: "approval-matrices.read",
  APPROVAL_MATRICES_CREATE: "approval-matrices.create",
  APPROVAL_MATRICES_UPDATE: "approval-matrices.update",
  APPROVAL_MATRICES_DELETE: "approval-matrices.delete",

  ATTENDANCE_READ: "attendance.read",
  ATTENDANCE_READ_OWN: "attendance.read.own",
  ATTENDANCE_READ_TEAM: "attendance.read.team",
  ATTENDANCE_READ_ALL: "attendance.read.all",
  ATTENDANCE_CORRECTION_READ: "attendance.correction.read",
  ATTENDANCE_CORRECTION_CREATE: "attendance.correction.create",
  ATTENDANCE_CORRECTION_READ_OWN: "attendance.correction.readOwn",
  ATTENDANCE_CORRECTION_READ_TEAM: "attendance.correction.readTeam",
  ATTENDANCE_CORRECTION_APPROVE: "attendance.correction.approve",
  ATTENDANCE_CORRECTION_REJECT: "attendance.correction.reject",
  ATTENDANCE_CORRECTION_CANCEL: "attendance.correction.cancel",
  ATTENDANCE_CORRECTION_MANAGE: "attendance.correction.manage",
  ATTENDANCE_UPDATE: "attendance.update",
  ATTENDANCE_OVERRIDE: "attendance.override",
  ATTENDANCE_CHECKIN: "attendance.checkin",
  ATTENDANCE_CHECKOUT: "attendance.checkout",
  ATTENDANCE_MANAGE: "attendance.manage",
  ATTENDANCE_IMPORT: "attendance.import",
  ATTENDANCE_EXPORT: "attendance.export",
  ATTENDANCE_INTEGRATION_MANAGE: "attendance.integration.manage",

  AGENT_SETTINGS_READ: "agent.settings.read",
  AGENT_SETTINGS_MANAGE: "agent.settings.manage",

  WORK_PROFILES_READ: "work-profiles.read",
  WORK_PROFILES_MANAGE: "work-profiles.manage",

  WORK_ITEMS_READ: "work-items.read",
  WORK_ITEMS_WRITE: "work-items.write",
  WORK_QUEUES_READ: "work-queues.read",
  WORK_QUEUES_MANAGE: "work-queues.manage",

  /* WP-15.S1: confidential internal cost and billable rates (work-intelligence). */
  LABOR_RATES_READ: "labor-rates.read",
  LABOR_RATES_MANAGE: "labor-rates.manage",
  /* WP-38.S3: equipment and asset downtime events. Mirror of the API privileges. */
  WORK_DOWNTIME_READ: "work-downtime.read",
  WORK_DOWNTIME_MANAGE: "work-downtime.manage",
  WORK_DOWNTIME_REPORT: "work-downtime.report",
  /* WP-14.S1: the equipment register and its purchase-cost view. Mirror of the API privileges. */
  WORK_ASSETS_READ: "work-assets.read",
  WORK_ASSETS_MANAGE: "work-assets.manage",
  WORK_ASSETS_ASSIGN: "work-assets.assign",
  WORK_ASSET_COSTS_READ: "work-asset-costs.read",
  WORK_ASSET_COSTS_WRITE: "work-asset-costs.write",
  WORK_ASSETS_ACKNOWLEDGE: "work-assets.acknowledge",
  /* WP-14.S3: access catalogue and requests. Mirror of the API keys. */
  ACCESS_REQUESTS_READ: "access-requests.read",
  ACCESS_REQUESTS_REQUEST: "access-requests.request",
  ACCESS_REQUESTS_APPROVE: "access-requests.approve",
  ACCESS_REQUESTS_PROVISION: "access-requests.provision",
  ACCESS_REQUESTS_MANAGE: "access-requests.manage",
  /* WP-14.S4: clearance of equipment and access for a leaver or mover. */
  CLEARANCE_READ: "clearance.read",
  CLEARANCE_MANAGE: "clearance.manage",
  CLEARANCE_WAIVE: "clearance.waive",
  /* WP-37.S1: quality contracts. Mirror of the API privileges. */
  WORK_QUALITY_READ: "work-quality.read",
  WORK_QUALITY_REVIEW: "work-quality.review",
  WORK_QUALITY_MANAGE: "work-quality.manage",
  WORK_INCIDENTS_REPORT: "work-incidents.report",
  WORK_INCIDENTS_READ: "work-incidents.read",
  WORK_INCIDENTS_INVESTIGATE: "work-incidents.investigate",
  WORK_INCIDENTS_MANAGE: "work-incidents.manage",
  SKILLS_READ: "skills.read",
  SKILLS_MANAGE: "skills.manage",
  TRAINING_READ: "training.read",
  TRAINING_MANAGE: "training.manage",
  TRAINING_ASSIGN: "training.assign",
  CERTIFICATIONS_READ: "certifications.read",
  CERTIFICATIONS_SUBMIT: "certifications.submit",
  CERTIFICATIONS_MANAGE: "certifications.manage",
  DEVELOPMENT_READ: "development.read",
  DEVELOPMENT_SUBMIT: "development.submit",
  DEVELOPMENT_MANAGE: "development.manage",
  COMPETENCIES_READ: "competencies.read",
  COMPETENCIES_MANAGE: "competencies.manage",
  KPI_READ: "kpi.read",
  KPI_MANAGE: "kpi.manage",
  KPI_ASSIGN: "kpi.assign",
  RECRUITMENT_REQUISITION_READ: "recruitment.requisition.read",
  RECRUITMENT_REQUISITION_CREATE: "recruitment.requisition.create",
  RECRUITMENT_REQUISITION_APPROVE: "recruitment.requisition.approve",
  RECRUITMENT_REQUISITION_MANAGE: "recruitment.requisition.manage",
  ANNOUNCEMENTS_READ: "announcements.read",
  ANNOUNCEMENTS_MANAGE: "announcements.manage",
  POLICY_ACKNOWLEDGEMENTS_READ: "policy-acknowledgements.read",
  POLICY_ACKNOWLEDGEMENTS_ACKNOWLEDGE: "policy-acknowledgements.acknowledge",
  KNOWLEDGE_READ: "knowledge.read",
  KNOWLEDGE_MANAGE: "knowledge.manage",
  SURVEYS_READ: "surveys.read",
  SURVEYS_RESPOND: "surveys.respond",
  SURVEYS_MANAGE: "surveys.manage",
  SURVEYS_RESULTS: "surveys.results",
  SERVICE_CATALOG_READ: "service-catalog.read",
  SERVICE_CATALOG_REQUEST: "service-catalog.request",
  SERVICE_CATALOG_MANAGE: "service-catalog.manage",
  SERVICE_CASES_READ: "service-cases.read",
  SERVICE_CASES_RESPOND: "service-cases.respond",
  SERVICE_CASES_HANDLE: "service-cases.handle",
  SERVICE_CASES_MANAGE: "service-cases.manage",
  /* ITEM-0251 / ITEM-0254 (ADR-0033, ADR-0034): mirror of the API privileges. */
  PROJECT_COSTS_READ: "project-costs.read",
  PROJECT_COSTS_MANAGE: "project-costs.manage",
  PROJECT_LIFECYCLE_CREATE: "project-lifecycle.create",
  PROJECT_LIFECYCLE_UPDATE: "project-lifecycle.update",

  CONTRIBUTIONS_READ: "contributions.read",
  CONTRIBUTIONS_WRITE: "contributions.write",
  CONTRIBUTIONS_VERIFY: "contributions.verify",

  DAILY_UPDATES_READ: "daily-updates.read",
  DAILY_UPDATES_WRITE: "daily-updates.write",
  DAILY_UPDATES_ACKNOWLEDGE: "daily-updates.acknowledge",
  DAILY_UPDATES_MANAGE: "daily-updates.manage",
  ROSTER_READ: "roster.read",
  ROSTER_MANAGE: "roster.manage",
  ROSTER_EXCEPTION: "roster.exception",

  TIMESHEETS_READ: "timesheets.read",
  TIMESHEETS_CREATE: "timesheets.create",
  TIMESHEETS_WRITE: "timesheets.write",
  TIMESHEETS_APPROVE: "timesheets.approve",
  TIMESHEETS_REJECT: "timesheets.reject",
  TIMESHEETS_IMPORT: "timesheets.import",
  TIMESHEETS_EXPORT: "timesheets.export",
  TIMESHEETS_TEMPLATE_EXPORT: "timesheets.template.export",
  TIMESHEETS_LOCK: "timesheets.lock",
  TIMESHEETS_UNLOCK: "timesheets.unlock",
  TIMESHEETS_SETTINGS_READ: "timesheets.settings.read",
  TIMESHEETS_SETTINGS_UPDATE: "timesheets.settings.update",
  TIMESHEETS_WITHDRAW: "timesheets.withdraw",
  TIMESHEETS_APPROVE_PROJECT: "timesheets.approve.project",
  TIMESHEETS_READ_PAYROLL: "timesheets.read.payroll",
  TIMESHEETS_READ_HR: "timesheets.read.hr",
  TIMESHEETS_REOPEN: "timesheets.reopen",
  TIMESHEETS_OVERRIDE: "timesheets.override",
  TIMESHEETS_EXPORT_AUDIT: "timesheets.export.audit",
  TIMESHEETS_PAYROLL_HANDOFF: "timesheets.payroll.handoff",
  TIMESHEETS_POLICY_CONFIGURE: "timesheets.policy.configure",
  TIMESHEETS_POLICY_RESOLUTION_READ: "timesheets.policy.resolution.read",
  TIMESHEETS_ACCESS_OVERRIDE: "timesheets.access.override",
  TIMESHEETS_BULK_APPROVE: "timesheets.bulk.approve",
  TIMESHEETS_BULK_REJECT: "timesheets.bulk.reject",
  TIMESHEETS_SENSITIVE_NOTES_READ: "timesheets.notes.sensitive.read",
  TIMESHEETS_JOBS_RUN: "timesheets.jobs.run",

  PROJECTS_READ: "projects.read",
  PROJECTS_CREATE: "projects.create",
  PROJECTS_UPDATE: "projects.update",
  PROJECTS_ASSIGN: "projects.assign",
  // BUG-2007 - real delete, wired into the standard runtime's delete command.
  PROJECTS_DELETE: "projects.delete",
  CUSTOMERS_READ: "customers.read",
  CUSTOMERS_CREATE: "customers.create",
  CUSTOMERS_WRITE: "customers.write",
  CUSTOMERS_DELETE: "customers.delete",
  CUSTOMERS_ASSIGN: "customers.assign",
  CUSTOMERS_SHARE: "customers.share",

  RECRUITMENT_READ: "recruitment.read",
  RECRUITMENT_CREATE: "recruitment.create",
  RECRUITMENT_UPDATE: "recruitment.update",
  RECRUITMENT_ADVANCE: "recruitment.advance",

  ONBOARDING_READ: "onboarding.read",
  ONBOARDING_CREATE: "onboarding.create",
  ONBOARDING_UPDATE: "onboarding.update",

  PAYROLL_READ: "payroll.read",
  PAYROLL_WRITE: "payroll.write",
  PAYROLL_RUN: "payroll.run",
  PAYROLL_REVIEW: "payroll.review",
  PAYROLL_FINALIZE: "payroll.finalize",
  PAYROLL_EXPORT: "payroll.export",
  PAYROLL_SETTINGS_READ: "payroll.settings.read",
  PAYROLL_SETTINGS_UPDATE: "payroll.settings.update",

  PAYROLL_CALENDARS_READ: "payroll-calendars.read",
  PAYROLL_CALENDARS_MANAGE: "payroll-calendars.manage",

  PAYROLL_PERIODS_READ: "payroll-periods.read",
  PAYROLL_PERIODS_MANAGE: "payroll-periods.manage",

  PAYROLL_RUNS_READ: "payroll-runs.read",
  PAYROLL_RUNS_CREATE: "payroll-runs.create",
  PAYROLL_RUNS_CALCULATE: "payroll-runs.calculate",
  PAYROLL_RUNS_LOCK: "payroll-runs.lock",
  PAYROLL_RUNS_DELETE: "payroll-runs.delete",

  PAYSLIPS_READ_ALL: "payslips.read-all",
  PAYSLIPS_READ_OWN: "payslips.read-own",
  PAYSLIPS_MANAGE: "payslips.manage",
  PAYSLIPS_PUBLISH: "payslips.publish",
  PAYSLIPS_VOID: "payslips.void",

  CLAIM_TYPES_READ: "claim-types.read",
  CLAIM_TYPES_MANAGE: "claim-types.manage",

  CLAIMS_READ_ALL: "claims.read-all",
  CLAIMS_READ_OWN: "claims.read-own",
  CLAIMS_CREATE: "claims.create",
  CLAIMS_UPDATE: "claims.update",
  CLAIMS_MANAGER_APPROVE: "claims.manager-approve",
  CLAIMS_PAYROLL_APPROVE: "claims.payroll-approve",
  CLAIMS_REJECT: "claims.reject",
  CLAIMS_CANCEL: "claims.cancel",

  BUSINESS_TRIPS_READ_ALL: "business-trips.read-all",
  BUSINESS_TRIPS_READ_OWN: "business-trips.read-own",
  BUSINESS_TRIPS_CREATE: "business-trips.create",
  BUSINESS_TRIPS_UPDATE: "business-trips.update",
  BUSINESS_TRIPS_APPROVE: "business-trips.approve",
  BUSINESS_TRIPS_REJECT: "business-trips.reject",
  BUSINESS_TRIPS_CANCEL: "business-trips.cancel",

  TADA_POLICIES_READ: "tada-policies.read",
  TADA_POLICIES_MANAGE: "tada-policies.manage",

  TIME_PAYROLL_POLICIES_READ: "time-payroll-policies.read",
  TIME_PAYROLL_POLICIES_MANAGE: "time-payroll-policies.manage",

  OVERTIME_POLICIES_READ: "overtime-policies.read",
  OVERTIME_POLICIES_MANAGE: "overtime-policies.manage",

  PAYROLL_TIME_INPUTS_READ: "payroll-time-inputs.read",
  PAYROLL_TIME_INPUTS_PREPARE: "payroll-time-inputs.prepare",

  TAX_RULES_READ: "tax-rules.read",
  TAX_RULES_MANAGE: "tax-rules.manage",
  EMPLOYEE_TAX_PROFILES_READ: "employee-tax-profiles.read",
  EMPLOYEE_TAX_PROFILES_MANAGE: "employee-tax-profiles.manage",
  PAYROLL_TAX_CALCULATE: "payroll-tax.calculate",

  PAYROLL_GL_READ: "payroll-gl.read",
  PAYROLL_GL_MANAGE: "payroll-gl.manage",

  PAYROLL_JOURNAL_READ: "payroll-journal.read",
  PAYROLL_JOURNAL_GENERATE: "payroll-journal.generate",
  PAYROLL_JOURNAL_EXPORT: "payroll-journal.export",

  PAY_COMPONENTS_READ: "pay-components.read",
  PAY_COMPONENTS_MANAGE: "pay-components.manage",

  COMPENSATION_READ: "compensation.read",
  COMPENSATION_MANAGE: "compensation.manage",

  POLICIES_READ: "policies.read",
  POLICIES_MANAGE: "policies.manage",

  DOCUMENTS_READ: "documents.read",
  DOCUMENTS_UPLOAD: "documents.upload",
  DOCUMENTS_UPDATE: "documents.update",

  CUSTOMIZATION_READ: "customization.read",
  CUSTOMIZATION_ACCESS: "customization.access",
  CUSTOMIZATION_MODULES_READ: "customization.modules.read",
  CUSTOMIZATION_MODULES_MANAGE: "customization.modules.manage",
  CUSTOMIZATION_TABLES_READ: "customization.tables.read",
  CUSTOMIZATION_TABLE_MANAGE: "customization.table.manage",
  CUSTOMIZATION_COLUMNS_READ: "customization.columns.read",
  CUSTOMIZATION_COLUMN_MANAGE: "customization.column.manage",
  CUSTOMIZATION_FIELDS_MANAGE: "customization.fields.manage",
  CUSTOMIZATION_VIEWS_READ: "customization.views.read",
  CUSTOMIZATION_VIEWS_CREATE: "customization.views.create",
  CUSTOMIZATION_VIEWS_UPDATE: "customization.views.update",
  CUSTOMIZATION_VIEWS_DELETE: "customization.views.delete",
  CUSTOMIZATION_VIEWS_MANAGE: "customization.views.manage",
  CUSTOMIZATION_FORMS_READ: "customization.forms.read",
  CUSTOMIZATION_FORM_MANAGE: "customization.form.manage",
  CUSTOMIZATION_FORMS_MANAGE: "customization.forms.manage",
  CUSTOMIZATION_VIEW_MANAGE: "customization.view.manage",
  CUSTOMIZATION_CHOICE_LISTS_MANAGE: "customization.choice-lists.manage",
  CUSTOMIZATION_RELATIONSHIPS_MANAGE: "customization.relationships.manage",
  CUSTOMIZATION_ACTION_BARS_MANAGE: "customization.action-bars.manage",
  CUSTOMIZATION_PACKAGES_MANAGE: "customization.packages.manage",
  CUSTOMIZATION_PUBLISH_CENTER_READ: "customization.publish-center.read",
  CUSTOMIZATION_IMPORT_PREVIEW: "customization.import.preview",
  CUSTOMIZATION_EXPORT: "customization.export",
  CUSTOMIZATION_PUBLISH: "customization.publish",
  WIDGET_MANAGE: "widget.manage",
  TIMELINE_READ: "timeline.read",
  TIMELINE_MANAGE_TEMPLATES: "timeline.manage.templates",

  BUSINESS_UNITS_READ: "business-units.read",
} as const;

/*
 * The capabilities a subscription plan sells, mirrored from the API's
 * `TENANT_FEATURE_DEFINITIONS`.
 *
 * All thirteen are listed, not just the ones the sidebar happens to gate. The
 * settings entitlement map attributes every settings page to one of these, and
 * an attribution can only be as complete as this constant — when this held
 * eight of the twelve, `organization`, `documents`, `notifications` and
 * `branding` were unexpressible, which is a quiet way for a gate to be missing.
 *
 * These are NOT permissions. A permission asks whether this user may act; a
 * feature key asks whether this tenant bought the capability at all. A caller
 * holding every permission is still refused a capability the plan does not
 * include, and no role bypasses that.
 */
export const FEATURE_KEYS = {
  EMPLOYEES: "employees",
  ORGANIZATION: "organization",
  LEAVE: "leave",
  ATTENDANCE: "attendance",
  TIMESHEETS: "timesheets",
  PROJECTS: "projects",
  WORK_MANAGEMENT: "work-management",
  WORK_INTELLIGENCE: "work-intelligence",
  PAYROLL: "payroll",
  RECRUITMENT: "recruitment",
  ONBOARDING: "onboarding",
  DOCUMENTS: "documents",
  NOTIFICATIONS: "notifications",
  BRANDING: "branding",
  DESKTOP_AGENT: "desktop-agent",
  ATTENDANCE_INTEGRATIONS: "attendance-integrations",
  COMPLIANCE: "compliance",
  DATA_IMPORT_EXPORT: "data-import-export",
  ADVANCED_DATA_MANAGEMENT: "advanced-data-management",
  EMAIL_TEMPLATE_CUSTOMIZATION: "email-template-customization",
  EMAIL_WHITE_LABEL: "email-white-label",
} as const;

export type FeatureKey = (typeof FEATURE_KEYS)[keyof typeof FEATURE_KEYS];
