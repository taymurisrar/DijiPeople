import {
  RoleAccessLevel,
  SecurityAccessLevel,
  SecurityPrivilege,
} from '@prisma/client';

export type RbacEntityDefinition = {
  key: string;
  label: string;
  category: string;
};

export type MiscPermissionDefinition = {
  key: string;
  label: string;
  description: string;
  category: string;
};

export type SystemRoleKey =
  | 'global-admin'
  | 'system-admin'
  | 'system-customizer'
  | 'ceo'
  | 'manager'
  | 'hr'
  | 'recruiter'
  | 'payroll-manager'
  | 'employee';

export const ROLE_KEYS = {
  GLOBAL_ADMIN: 'global-admin',
  SYSTEM_ADMIN: 'system-admin',
  SYSTEM_CUSTOMIZER: 'system-customizer',
  CEO: 'ceo',
  MANAGER: 'manager',
  HR: 'hr',
  RECRUITER: 'recruiter',
  PAYROLL_MANAGER: 'payroll-manager',
  EMPLOYEE: 'employee',
} as const satisfies Record<string, SystemRoleKey>;

export const ENTITY_KEYS = {
  EMPLOYEES: 'employees',
  EMPLOYEE_LEVELS: 'employee-levels',
  USERS: 'users',
  ROLES: 'roles',
  CANDIDATES: 'candidates',
  JOBS: 'jobs',
  ONBOARDING: 'onboarding',
  ATTENDANCE: 'attendance',
  AGENT: 'agent',
  TIMESHEETS: 'timesheets',
  LEAVE_REQUESTS: 'leave-requests',
  PAYROLL: 'payroll',
  PAYROLL_CALENDARS: 'payroll-calendars',
  PAYROLL_PERIODS: 'payroll-periods',
  PAYROLL_RUNS: 'payroll-runs',
  PAYSLIPS: 'payslips',
  CLAIM_TYPES: 'claim-types',
  CLAIMS: 'claims',
  BENEFITS: 'benefits',
  LOANS: 'loans',
  EMPLOYEE_BANK_ACCOUNTS: 'employee-bank-accounts',
  BUSINESS_TRIPS: 'business-trips',
  TADA_POLICIES: 'tada-policies',
  TIME_PAYROLL_POLICIES: 'time-payroll-policies',
  OVERTIME_POLICIES: 'overtime-policies',
  PAYROLL_TIME_INPUTS: 'payroll-time-inputs',
  TAX_RULES: 'tax-rules',
  EMPLOYEE_TAX_PROFILES: 'employee-tax-profiles',
  PAYROLL_GL: 'payroll-gl',
  PAYROLL_JOURNAL: 'payroll-journal',
  PAY_COMPONENTS: 'pay-components',
  COMPENSATION: 'compensation',
  LABOR_RATES: 'labor-rates',
  // DP-MASTER WP-38.S3: equipment/asset downtime events; READ and MANAGE only.
  WORK_DOWNTIME: 'work-downtime',
  // DP-MASTER WP-14.S1: the equipment register has its own keys, and the cost view is a
  // separate financial privilege.
  WORK_ASSETS: 'work-assets',
  WORK_ASSET_COSTS: 'work-asset-costs',
  ACCESS_REQUESTS: 'access-requests',
  CLEARANCE: 'clearance',
  // DP-MASTER WP-37.S1: quality rubrics, sampling plans and reviews; READ, APPROVE (review) and MANAGE.
  WORK_QUALITY: 'work-quality',
  WORK_INCIDENTS: 'work-incidents',
  // DP-MASTER WP-12.S1: the skill catalogue; READ and MANAGE only.
  SKILLS: 'skills',
  // DP-MASTER WP-12.S3: the training catalogue; READ and MANAGE (assign comes with S4).
  TRAINING: 'training',
  // DP-MASTER WP-12.S6: employee certificates and their types.
  CERTIFICATIONS: 'certifications',
  // DP-MASTER WP-12.S8: development plans and internal opportunities; READ, CREATE (own) and MANAGE.
  DEVELOPMENT: 'development',
  // DP-MASTER WP-11.S4: the competency framework and role competency profiles; READ and MANAGE.
  COMPETENCIES: 'competencies',
  // DP-MASTER WP-31.S1: KPI definitions and their immutable versions; READ and MANAGE.
  KPI_DEFINITIONS: 'kpi-definitions',
  // DP-MASTER WP-07.S1: hiring requisitions and headcount budgets; READ, CREATE, APPROVE and MANAGE.
  REQUISITIONS: 'requisitions',
  // DP-MASTER WP-13.S2: announcements; READ is the notices addressed to you, MANAGE authors them.
  ANNOUNCEMENTS: 'announcements',
  // DP-MASTER WP-13.S7: the knowledge base; READ is the articles addressed to you, MANAGE writes, versions and publishes them.
  KNOWLEDGE: 'knowledge',
  // DP-MASTER WP-13.S8: surveys; READ lists yours, CREATE answers, MANAGE writes and runs them, EXPORT reads the aggregate results.
  SURVEYS: 'surveys',
  // DP-MASTER WP-13.S3: a person's own acknowledgements of policy campaigns; managing campaigns is policies:MANAGE.
  POLICY_ACKNOWLEDGEMENTS: 'policy-acknowledgements',
  // DP-MASTER WP-13.S4: the service catalogue; READ is the visible catalogue and your own requests, CREATE submits your own, MANAGE shapes it.
  SERVICE_CATALOG: 'service-catalog',
  // DP-MASTER WP-13.S5: service cases; READ is your own cases, CREATE answers on them, WRITE is queue handling, MANAGE shapes queues and routes.
  SERVICE_CASES: 'service-cases',
  // ITEM-0251 (ADR-0033): a project's labor cost and margin; READ and MANAGE only.
  PROJECT_COSTS: 'project-costs',
  // ITEM-0254 (ADR-0034): templates, apply-template and closure; MANAGE only.
  PROJECT_LIFECYCLE: 'project-lifecycle',
  POLICIES: 'policies',
  DOCUMENTS: 'documents',
  PROJECTS: 'projects',
  SETTINGS: 'settings',
  TENANT_SETTINGS_RESOLVED: 'tenant-settings-resolved',
  USER_PREFERENCES: 'user-preferences',
  REPORTS: 'reports',
  CUSTOMIZATION: 'customization',
  HIERARCHY: 'hierarchy',
  TEAMS: 'teams',
  MODULE_VIEWS: 'module-views',
  BRANDING: 'branding',
  TENANT_ADMINISTRATION: 'tenant-administration',
  CLIENT_ACCOUNTS: 'client-accounts',
  CUSTOM_RECORDS: 'custom-records',

  // Desktop Activity analytics (TASK-0028). Separate from AGENT, which governs
  // configuring the desktop agent: this governs reading what it reported.
  DESKTOP_ANALYTICS: 'desktop-analytics',
} as const;

export const MISC_PERMISSION_KEYS = {
  TENANT_SETTINGS_MANAGE: 'tenant.settings.manage',
  BRANDING_MANAGE: 'branding.manage',
  BILLING_VIEW: 'billing.view',
  BILLING_MANAGE: 'billing.manage',
  INTEGRATIONS_MANAGE: 'integrations.manage',
  API_TOKENS_MANAGE: 'api-tokens.manage',
  AUDIT_VIEW: 'audit.view',
  SUPPORT_IMPERSONATE: 'support.impersonate',
  REPORTS_EXPORT: 'reports.export',
  CUSTOMIZATION_ACCESS: 'customization.access',
  CUSTOMIZATION_PUBLISH: 'customization.publish',
  CUSTOMIZATION_MODULES_READ: 'customization.modules.read',
  CUSTOMIZATION_MODULES_MANAGE: 'customization.modules.manage',
  CUSTOMIZATION_FIELDS_MANAGE: 'customization.fields.manage',
  CUSTOMIZATION_FORMS_MANAGE: 'customization.forms.manage',
  CUSTOMIZATION_VIEWS_MANAGE: 'customization.views.manage',
  CUSTOMIZATION_CHOICE_LISTS_MANAGE: 'customization.choice-lists.manage',
  CUSTOMIZATION_RELATIONSHIPS_MANAGE: 'customization.relationships.manage',
  CUSTOMIZATION_ACTION_BARS_MANAGE: 'customization.action-bars.manage',
  CUSTOMIZATION_PACKAGES_MANAGE: 'customization.packages.manage',
  CUSTOMIZATION_PACKAGES_RELEASE: 'customization.packages.release',
  CUSTOMIZATION_PACKAGES_IMPORT: 'customization.packages.import',
  CUSTOMIZATION_PACKAGES_UNINSTALL: 'customization.packages.uninstall',
  CUSTOMIZATION_PUBLISH_CENTER_READ: 'customization.publish-center.read',
  CUSTOMIZATION_IMPORT_PREVIEW: 'customization.import.preview',
  CUSTOMIZATION_EXPORT: 'customization.export',
  NOTIFICATION_TEMPLATES_MANAGE: 'notification.templates.manage',
  ORGANIZATION_MANAGE: 'organization.manage',

  USERS_READ: 'users.read',
  BUSINESS_UNITS_READ: 'business-units.read',

  ROLES_MANAGE: 'roles.manage',
  ROLES_READ: 'roles.read',
  TEAM_MEMBERSHIP_MANAGE: 'teams.members.manage',
} as const;

export const ACCESS_SCOPE_KEYS = {
  NONE: SecurityAccessLevel.NONE,
  SELF: SecurityAccessLevel.SELF,
  TEAM: SecurityAccessLevel.TEAM,
  BUSINESS_UNIT: SecurityAccessLevel.BUSINESS_UNIT,
  PARENT_CHILD_BUSINESS_UNIT: SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
  ORGANIZATION: SecurityAccessLevel.ORGANIZATION,
  TENANT: SecurityAccessLevel.TENANT,
} as const;

export const ACTION_KEYS = {
  READ: SecurityPrivilege.READ,
  CREATE: SecurityPrivilege.CREATE,
  WRITE: SecurityPrivilege.WRITE,
  DELETE: SecurityPrivilege.DELETE,
  ASSIGN: SecurityPrivilege.ASSIGN,
  SHARE: SecurityPrivilege.SHARE,
  APPEND: SecurityPrivilege.APPEND,
  APPEND_TO: SecurityPrivilege.APPEND_TO,
  IMPORT: SecurityPrivilege.IMPORT,
  EXPORT: SecurityPrivilege.EXPORT,
  APPROVE: SecurityPrivilege.APPROVE,
  REJECT: SecurityPrivilege.REJECT,
  MANAGE: SecurityPrivilege.MANAGE,
  CONFIGURE: SecurityPrivilege.CONFIGURE,
  CUSTOMIZE: SecurityPrivilege.CUSTOMIZE,
} as const;

export const RBAC_PRIVILEGES = [
  SecurityPrivilege.READ,
  SecurityPrivilege.CREATE,
  SecurityPrivilege.WRITE,
  SecurityPrivilege.DELETE,
  SecurityPrivilege.ASSIGN,
  SecurityPrivilege.SHARE,
  SecurityPrivilege.APPEND,
  SecurityPrivilege.APPEND_TO,
  SecurityPrivilege.IMPORT,
  SecurityPrivilege.EXPORT,
  SecurityPrivilege.APPROVE,
  SecurityPrivilege.REJECT,
  SecurityPrivilege.MANAGE,
  SecurityPrivilege.CONFIGURE,
  SecurityPrivilege.CUSTOMIZE,
] as const;

export const RBAC_ENTITIES: RbacEntityDefinition[] = [
  { key: ENTITY_KEYS.EMPLOYEES, label: 'Employees', category: 'People' },
  {
    key: ENTITY_KEYS.CUSTOM_RECORDS,
    label: 'Custom Table Records',
    category: 'Customization',
  },
  { key: ENTITY_KEYS.HIERARCHY, label: 'Hierarchy', category: 'People' },
  {
    key: ENTITY_KEYS.EMPLOYEE_LEVELS,
    label: 'Employee Levels',
    category: 'People',
  },
  { key: ENTITY_KEYS.USERS, label: 'Users', category: 'Security' },
  { key: ENTITY_KEYS.ROLES, label: 'Roles', category: 'Security' },
  { key: ENTITY_KEYS.TEAMS, label: 'Teams', category: 'Security' },
  { key: ENTITY_KEYS.CANDIDATES, label: 'Candidates', category: 'Recruitment' },
  { key: ENTITY_KEYS.JOBS, label: 'Jobs', category: 'Recruitment' },
  { key: ENTITY_KEYS.ONBOARDING, label: 'Onboarding', category: 'Recruitment' },
  { key: ENTITY_KEYS.ATTENDANCE, label: 'Attendance', category: 'Workforce' },
  {
    key: ENTITY_KEYS.AGENT,
    label: 'Desktop Agent',
    category: 'Workforce',
  },
  { key: ENTITY_KEYS.TIMESHEETS, label: 'Timesheets', category: 'Workforce' },
  {
    key: ENTITY_KEYS.LEAVE_REQUESTS,
    label: 'Leave Requests',
    category: 'Workforce',
  },
  { key: ENTITY_KEYS.PAYROLL, label: 'Payroll', category: 'Finance' },
  {
    key: ENTITY_KEYS.PAYROLL_CALENDARS,
    label: 'Payroll Calendars',
    category: 'Finance',
  },
  {
    key: ENTITY_KEYS.PAYROLL_PERIODS,
    label: 'Payroll Periods',
    category: 'Finance',
  },
  {
    key: ENTITY_KEYS.PAYROLL_RUNS,
    label: 'Payroll Runs',
    category: 'Finance',
  },
  {
    key: ENTITY_KEYS.PAYSLIPS,
    label: 'Payslips',
    category: 'Finance',
  },
  {
    key: ENTITY_KEYS.CLAIM_TYPES,
    label: 'Claim Types',
    category: 'Finance',
  },
  {
    key: ENTITY_KEYS.CLAIMS,
    label: 'Claims',
    category: 'Finance',
  },
  { key: ENTITY_KEYS.BENEFITS, label: 'Benefits', category: 'Finance' },
  { key: ENTITY_KEYS.LOANS, label: 'Loans', category: 'Finance' },
  {
    key: ENTITY_KEYS.EMPLOYEE_BANK_ACCOUNTS,
    label: 'Employee Bank Accounts',
    category: 'Finance',
  },
  {
    key: ENTITY_KEYS.BUSINESS_TRIPS,
    label: 'Business Trips',
    category: 'Finance',
  },
  {
    key: ENTITY_KEYS.TADA_POLICIES,
    label: 'TA/DA Policies',
    category: 'Finance',
  },
  {
    key: ENTITY_KEYS.TIME_PAYROLL_POLICIES,
    label: 'Time Payroll Policies',
    category: 'Finance',
  },
  {
    key: ENTITY_KEYS.OVERTIME_POLICIES,
    label: 'Overtime Policies',
    category: 'Finance',
  },
  {
    key: ENTITY_KEYS.PAYROLL_TIME_INPUTS,
    label: 'Payroll Time Inputs',
    category: 'Finance',
  },
  {
    key: ENTITY_KEYS.TAX_RULES,
    label: 'Tax Rules',
    category: 'Finance',
  },
  {
    key: ENTITY_KEYS.EMPLOYEE_TAX_PROFILES,
    label: 'Employee Tax Profiles',
    category: 'Finance',
  },
  {
    key: ENTITY_KEYS.PAYROLL_GL,
    label: 'Payroll GL',
    category: 'Finance',
  },
  {
    key: ENTITY_KEYS.PAYROLL_JOURNAL,
    label: 'Payroll Journals',
    category: 'Finance',
  },
  {
    key: ENTITY_KEYS.PAY_COMPONENTS,
    label: 'Pay Components',
    category: 'Finance',
  },
  {
    key: ENTITY_KEYS.COMPENSATION,
    label: 'Compensation',
    category: 'Finance',
  },
  {
    key: ENTITY_KEYS.LABOR_RATES,
    label: 'Labor Rates',
    category: 'Finance',
  },
  {
    key: ENTITY_KEYS.WORK_DOWNTIME,
    label: 'Work Downtime',
    category: 'Operations',
  },
  {
    key: ENTITY_KEYS.WORK_ASSETS,
    label: 'Work Assets',
    category: 'Operations',
  },
  {
    key: ENTITY_KEYS.WORK_ASSET_COSTS,
    label: 'Work Asset Costs',
    category: 'Finance',
  },
  {
    key: ENTITY_KEYS.ACCESS_REQUESTS,
    label: 'Access Requests',
    category: 'Operations',
  },
  {
    key: ENTITY_KEYS.CLEARANCE,
    label: 'Clearance',
    category: 'Operations',
  },
  {
    key: ENTITY_KEYS.WORK_QUALITY,
    label: 'Work Quality',
    category: 'Operations',
  },
  {
    key: ENTITY_KEYS.WORK_INCIDENTS,
    label: 'Work Incidents',
    category: 'Operations',
  },
  {
    key: ENTITY_KEYS.SKILLS,
    label: 'Skills',
    category: 'People',
  },
  {
    key: ENTITY_KEYS.TRAINING,
    label: 'Training',
    category: 'People',
  },
  {
    key: ENTITY_KEYS.CERTIFICATIONS,
    label: 'Certifications',
    category: 'People',
  },
  {
    key: ENTITY_KEYS.DEVELOPMENT,
    label: 'Development',
    category: 'People',
  },
  {
    key: ENTITY_KEYS.COMPETENCIES,
    label: 'Competencies',
    category: 'People',
  },
  {
    key: ENTITY_KEYS.KPI_DEFINITIONS,
    label: 'KPI Definitions',
    category: 'People',
  },
  {
    key: ENTITY_KEYS.REQUISITIONS,
    label: 'Hiring Requisitions',
    category: 'Recruitment',
  },
  {
    key: ENTITY_KEYS.ANNOUNCEMENTS,
    label: 'Announcements',
    category: 'People',
  },
  {
    key: ENTITY_KEYS.KNOWLEDGE,
    label: 'Knowledge base',
    category: 'People',
  },
  {
    key: ENTITY_KEYS.SURVEYS,
    label: 'Surveys',
    category: 'People',
  },
  {
    key: ENTITY_KEYS.POLICY_ACKNOWLEDGEMENTS,
    label: 'Policy acknowledgements',
    category: 'People',
  },
  {
    key: ENTITY_KEYS.SERVICE_CATALOG,
    label: 'Service catalogue',
    category: 'People',
  },
  {
    key: ENTITY_KEYS.SERVICE_CASES,
    label: 'Service cases',
    category: 'People',
  },
  {
    key: ENTITY_KEYS.PROJECT_COSTS,
    label: 'Project Costs',
    category: 'Finance',
  },
  {
    key: ENTITY_KEYS.PROJECT_LIFECYCLE,
    label: 'Project Lifecycle',
    category: 'Operations',
  },
  { key: ENTITY_KEYS.POLICIES, label: 'Policies', category: 'Administration' },
  { key: ENTITY_KEYS.DOCUMENTS, label: 'Documents', category: 'Operations' },
  { key: ENTITY_KEYS.PROJECTS, label: 'Projects', category: 'Operations' },
  { key: ENTITY_KEYS.SETTINGS, label: 'Settings', category: 'Administration' },
  {
    key: ENTITY_KEYS.TENANT_SETTINGS_RESOLVED,
    label: 'Resolved tenant settings',
    category: 'Administration',
  },
  {
    key: ENTITY_KEYS.USER_PREFERENCES,
    label: 'User preferences',
    category: 'Security',
  },
  { key: ENTITY_KEYS.REPORTS, label: 'Reports', category: 'Administration' },
  {
    key: ENTITY_KEYS.DESKTOP_ANALYTICS,
    label: 'Desktop Activity Analytics',
    category: 'Administration',
  },
  {
    key: ENTITY_KEYS.CUSTOMIZATION,
    label: 'Customization',
    category: 'Administration',
  },
  {
    key: ENTITY_KEYS.MODULE_VIEWS,
    label: 'Module Views',
    category: 'Administration',
  },
  { key: ENTITY_KEYS.BRANDING, label: 'Branding', category: 'Administration' },
  {
    key: ENTITY_KEYS.TENANT_ADMINISTRATION,
    label: 'Tenant Administration',
    category: 'Administration',
  },
  {
    key: ENTITY_KEYS.CLIENT_ACCOUNTS,
    label: 'Client Accounts',
    category: 'Client Management',
  },
];

export const MISC_PERMISSION_DEFINITIONS: MiscPermissionDefinition[] = [
  {
    key: MISC_PERMISSION_KEYS.TENANT_SETTINGS_MANAGE,
    label: 'Manage tenant settings',
    description: 'Change tenant-level configuration.',
    category: 'Tenant Administration',
  },
  {
    key: MISC_PERMISSION_KEYS.BRANDING_MANAGE,
    label: 'Manage branding',
    description: 'Update visual identity, logos, and portal presentation.',
    category: 'Tenant Administration',
  },
  {
    key: MISC_PERMISSION_KEYS.BILLING_VIEW,
    label: 'View billing',
    description: 'View subscription and billing status.',
    category: 'Tenant Administration',
  },
  {
    key: MISC_PERMISSION_KEYS.BILLING_MANAGE,
    label: 'Manage billing',
    description: 'Create billing sessions and reconcile subscriptions.',
    category: 'Tenant Administration',
  },
  {
    key: MISC_PERMISSION_KEYS.INTEGRATIONS_MANAGE,
    label: 'Manage integrations',
    description: 'Configure external systems and connectors.',
    category: 'Tenant Administration',
  },
  {
    key: MISC_PERMISSION_KEYS.API_TOKENS_MANAGE,
    label: 'Manage API tokens',
    description: 'Create and revoke tenant API credentials.',
    category: 'Security',
  },
  {
    key: MISC_PERMISSION_KEYS.AUDIT_VIEW,
    label: 'View audit logs',
    description: 'Inspect security and change audit history.',
    category: 'Security',
  },
  {
    key: MISC_PERMISSION_KEYS.SUPPORT_IMPERSONATE,
    label: 'Support impersonation',
    description: 'Use controlled support access where enabled.',
    category: 'Security',
  },
  {
    key: MISC_PERMISSION_KEYS.REPORTS_EXPORT,
    label: 'Export reports',
    description: 'Export reporting data from allowed scopes.',
    category: 'Reporting',
  },
  {
    key: MISC_PERMISSION_KEYS.CUSTOMIZATION_ACCESS,
    label: 'Access customization',
    description: 'Open customization tools and metadata workspaces.',
    category: 'Customization',
  },
  {
    key: MISC_PERMISSION_KEYS.CUSTOMIZATION_PUBLISH,
    label: 'Publish customization',
    description: 'Publish metadata changes to tenant users.',
    category: 'Customization',
  },
  {
    key: MISC_PERMISSION_KEYS.CUSTOMIZATION_MODULES_READ,
    label: 'Read customization modules',
    description: 'View module metadata in customization workspaces.',
    category: 'Customization',
  },
  {
    key: MISC_PERMISSION_KEYS.CUSTOMIZATION_MODULES_MANAGE,
    label: 'Manage customization modules',
    description: 'Manage module metadata in customization workspaces.',
    category: 'Customization',
  },
  {
    key: MISC_PERMISSION_KEYS.CUSTOMIZATION_FIELDS_MANAGE,
    label: 'Manage customization fields',
    description: 'Manage field metadata in customization workspaces.',
    category: 'Customization',
  },
  {
    key: MISC_PERMISSION_KEYS.CUSTOMIZATION_FORMS_MANAGE,
    label: 'Manage customization forms',
    description: 'Manage form metadata in customization workspaces.',
    category: 'Customization',
  },
  {
    key: MISC_PERMISSION_KEYS.CUSTOMIZATION_VIEWS_MANAGE,
    label: 'Manage customization views',
    description: 'Manage view metadata in customization workspaces.',
    category: 'Customization',
  },
  {
    key: MISC_PERMISSION_KEYS.CUSTOMIZATION_CHOICE_LISTS_MANAGE,
    label: 'Manage customization choice lists',
    description: 'Manage choice-list metadata in customization workspaces.',
    category: 'Customization',
  },
  {
    key: MISC_PERMISSION_KEYS.CUSTOMIZATION_RELATIONSHIPS_MANAGE,
    label: 'Manage customization relationships',
    description: 'Manage relationship metadata in customization workspaces.',
    category: 'Customization',
  },
  {
    key: MISC_PERMISSION_KEYS.CUSTOMIZATION_ACTION_BARS_MANAGE,
    label: 'Manage customization action bars',
    description: 'Manage action bar metadata in customization workspaces.',
    category: 'Customization',
  },
  {
    key: MISC_PERMISSION_KEYS.CUSTOMIZATION_PACKAGES_MANAGE,
    label: 'Manage customization packages',
    description: 'Manage metadata packages and package components.',
    category: 'Customization',
  },
  {
    key: MISC_PERMISSION_KEYS.CUSTOMIZATION_PACKAGES_RELEASE,
    label: 'Release customization packages',
    description:
      'Release immutable versions of customization packages and export them.',
    category: 'Customization',
  },
  {
    key: MISC_PERMISSION_KEYS.CUSTOMIZATION_PACKAGES_IMPORT,
    label: 'Import customization packages',
    description:
      'Apply customization packages exported from another environment to this workspace.',
    category: 'Customization',
  },
  {
    key: MISC_PERMISSION_KEYS.CUSTOMIZATION_PACKAGES_UNINSTALL,
    label: 'Uninstall customization packages',
    description:
      'Uninstall or detach customization packages installed from another environment.',
    category: 'Customization',
  },
  {
    key: MISC_PERMISSION_KEYS.CUSTOMIZATION_PUBLISH_CENTER_READ,
    label: 'Read publish center',
    description: 'Open the customization publish center.',
    category: 'Customization',
  },
  {
    key: MISC_PERMISSION_KEYS.CUSTOMIZATION_IMPORT_PREVIEW,
    label: 'Preview customization imports',
    description: 'Preview customization package imports before applying them.',
    category: 'Customization',
  },
  {
    key: MISC_PERMISSION_KEYS.CUSTOMIZATION_EXPORT,
    label: 'Export customization',
    description: 'Export customization package metadata.',
    category: 'Customization',
  },
  {
    key: MISC_PERMISSION_KEYS.NOTIFICATION_TEMPLATES_MANAGE,
    label: 'Manage notification templates',
    description: 'Create and update tenant notification templates.',
    category: 'Tenant Administration',
  },
  {
    key: MISC_PERMISSION_KEYS.ORGANIZATION_MANAGE,
    label: 'Manage organizations and business units',
    description: 'Maintain organization and business-unit hierarchy.',
    category: 'Organization',
  },
  {
    key: MISC_PERMISSION_KEYS.ROLES_MANAGE,
    label: 'Manage roles and permissions',
    description: 'Create roles, assign permissions, and manage user access.',
    category: 'Security',
  },
  {
    key: MISC_PERMISSION_KEYS.ROLES_READ,
    label: 'View roles and permissions',
    description: 'View roles, assign permissions, and manage user access.',
    category: 'Security',
  },
  {
    key: MISC_PERMISSION_KEYS.USERS_READ,
    label: 'View users',
    description: 'View tenant users for access management and assignment.',
    category: 'Security',
  },
  {
    key: MISC_PERMISSION_KEYS.BUSINESS_UNITS_READ,
    label: 'View business units',
    description:
      'View organization and business-unit hierarchy for access scoping.',
    category: 'Organization',
  },
  {
    key: MISC_PERMISSION_KEYS.TEAM_MEMBERSHIP_MANAGE,
    label: 'Manage team membership',
    description:
      'Create teams and maintain team members and team role assignments.',
    category: 'Security',
  },
];

export const SYSTEM_ROLE_DEFINITIONS: Array<{
  key: SystemRoleKey;
  name: string;
  description: string;
  accessLevel: RoleAccessLevel;
  isEditable: boolean;
}> = [
  {
    key: ROLE_KEYS.GLOBAL_ADMIN,
    name: 'Global Administrator',
    description: 'Tenant owner role with full tenant security authority.',
    accessLevel: RoleAccessLevel.TENANT,
    isEditable: false,
  },
  {
    key: ROLE_KEYS.SYSTEM_ADMIN,
    name: 'System Administrator',
    description:
      'Full tenant operational access without tenant-owner override rights.',
    accessLevel: RoleAccessLevel.TENANT,
    isEditable: false,
  },
  {
    key: ROLE_KEYS.SYSTEM_CUSTOMIZER,
    name: 'System Customizer',
    description: 'Customization and metadata configuration access.',
    accessLevel: RoleAccessLevel.TENANT,
    isEditable: false,
  },
  {
    key: ROLE_KEYS.CEO,
    name: 'CEO / Executive Viewer',
    description: 'Executive read visibility across the tenant operating scope.',
    accessLevel: RoleAccessLevel.TENANT,
    isEditable: false,
  },
  {
    key: ROLE_KEYS.MANAGER,
    name: 'Manager',
    description: 'Team workflow and reporting-line access.',
    accessLevel: RoleAccessLevel.PARENT_BU,
    isEditable: false,
  },
  {
    key: ROLE_KEYS.HR,
    name: 'HR Manager',
    description: 'People operations and workforce administration.',
    accessLevel: RoleAccessLevel.ORGANIZATION,
    isEditable: false,
  },
  {
    key: ROLE_KEYS.RECRUITER,
    name: 'Recruiter',
    description: 'Recruitment, candidate, jobs, and onboarding access.',
    accessLevel: RoleAccessLevel.BUSINESS_UNIT,
    isEditable: false,
  },
  {
    key: ROLE_KEYS.PAYROLL_MANAGER,
    name: 'Finance / Payroll Manager',
    description:
      'Payroll and finance operations role for compensation and payroll cycles.',
    accessLevel: RoleAccessLevel.ORGANIZATION,
    isEditable: false,
  },
  {
    key: ROLE_KEYS.EMPLOYEE,
    name: 'Employee Self-Service',
    description: 'Employee self-service access.',
    accessLevel: RoleAccessLevel.USER,
    isEditable: false,
  },
];

const FULL_MATRIX = Object.fromEntries(
  RBAC_ENTITIES.flatMap((entity) =>
    RBAC_PRIVILEGES.map((privilege) => [
      `${entity.key}:${privilege}`,
      SecurityAccessLevel.TENANT,
    ]),
  ),
) as Record<string, SecurityAccessLevel>;

function matrix(
  defaultAccessLevel: SecurityAccessLevel,
  overrides: Record<string, SecurityAccessLevel> = {},
) {
  return Object.fromEntries(
    RBAC_ENTITIES.flatMap((entity) =>
      RBAC_PRIVILEGES.map((privilege) => [
        `${entity.key}:${privilege}`,
        overrides[`${entity.key}:${privilege}`] ?? defaultAccessLevel,
      ]),
    ),
  ) as Record<string, SecurityAccessLevel>;
}

export const SYSTEM_ROLE_PRIVILEGES: Record<
  SystemRoleKey,
  Record<string, SecurityAccessLevel>
> = {
  [ROLE_KEYS.GLOBAL_ADMIN]: FULL_MATRIX,
  [ROLE_KEYS.SYSTEM_ADMIN]: {
    ...FULL_MATRIX,
    ...matrix(SecurityAccessLevel.TENANT, {
      'customization:CONFIGURE': SecurityAccessLevel.NONE,
      'customization:CUSTOMIZE': SecurityAccessLevel.NONE,
    }),
  },
  [ROLE_KEYS.SYSTEM_CUSTOMIZER]: matrix(SecurityAccessLevel.NONE, {
    // WP-37.S2: any employee may report an incident or hazard.
    'work-incidents:CREATE': SecurityAccessLevel.SELF,
    // WP-14.S1: an employee reads (only) the assets they hold.
    'work-assets:READ': SecurityAccessLevel.SELF,
    'work-assets:WRITE': SecurityAccessLevel.SELF,
    'access-requests:READ': SecurityAccessLevel.SELF,
    'access-requests:CREATE': SecurityAccessLevel.SELF,
    'access-requests:APPROVE': SecurityAccessLevel.SELF,
    'access-requests:ASSIGN': SecurityAccessLevel.SELF,
    'clearance:READ': SecurityAccessLevel.SELF,
    // WP-12.S1: the catalogue is not sensitive; everyone may read what skills exist.
    'skills:READ': SecurityAccessLevel.SELF,
    'training:READ': SecurityAccessLevel.SELF,
    // WP-12.S6: certificates. Everyone reads their own and submits their own; managers read their line.
    'certifications:READ': SecurityAccessLevel.SELF,
    'development:READ': SecurityAccessLevel.SELF,

    'competencies:READ': SecurityAccessLevel.SELF,

    'kpi-definitions:READ': SecurityAccessLevel.SELF,
    'certifications:CREATE': SecurityAccessLevel.SELF,
    'development:CREATE': SecurityAccessLevel.SELF,
    'user-preferences:READ': SecurityAccessLevel.SELF,
    'user-preferences:WRITE': SecurityAccessLevel.SELF,
    'tenant-settings-resolved:READ': SecurityAccessLevel.TENANT,
    'settings:READ': SecurityAccessLevel.TENANT,
    'settings:CONFIGURE': SecurityAccessLevel.TENANT,
    'customization:READ': SecurityAccessLevel.TENANT,
    'customization:CREATE': SecurityAccessLevel.TENANT,
    'customization:WRITE': SecurityAccessLevel.TENANT,
    'customization:DELETE': SecurityAccessLevel.TENANT,
    'customization:MANAGE': SecurityAccessLevel.TENANT,
    'customization:CONFIGURE': SecurityAccessLevel.TENANT,
    'customization:CUSTOMIZE': SecurityAccessLevel.TENANT,
    'customization:EXPORT': SecurityAccessLevel.TENANT,
    // ITEM-0248 (ADR-0032): package import routes require this privilege, which the
    // role did not hold, so it could add components to a package but not import one.
    // Deliberately NO employees privilege: the work profile and queue configuration
    // routes accept customization:READ/CONFIGURE (ADR-0032), so this role has no
    // access to employee data.
    'customization:IMPORT': SecurityAccessLevel.TENANT,
    'settings:CUSTOMIZE': SecurityAccessLevel.TENANT,
    'documents:READ': SecurityAccessLevel.TENANT,
    'documents:CONFIGURE': SecurityAccessLevel.TENANT,
    'custom-records:READ': SecurityAccessLevel.TENANT,
    'custom-records:CREATE': SecurityAccessLevel.TENANT,
    'custom-records:WRITE': SecurityAccessLevel.TENANT,
    'custom-records:DELETE': SecurityAccessLevel.TENANT,
  }),
  [ROLE_KEYS.CEO]: matrix(SecurityAccessLevel.NONE, {
    'user-preferences:READ': SecurityAccessLevel.SELF,
    'user-preferences:WRITE': SecurityAccessLevel.SELF,
    'tenant-settings-resolved:READ': SecurityAccessLevel.TENANT,
    'custom-records:READ': SecurityAccessLevel.TENANT,
    'employees:READ': SecurityAccessLevel.TENANT,
    'attendance:READ': SecurityAccessLevel.TENANT,
    'timesheets:READ': SecurityAccessLevel.TENANT,
    'leave-requests:READ': SecurityAccessLevel.TENANT,
    'payroll:READ': SecurityAccessLevel.TENANT,
    'documents:READ': SecurityAccessLevel.TENANT,
    'projects:READ': SecurityAccessLevel.TENANT,
    'reports:READ': SecurityAccessLevel.TENANT,
    'reports:EXPORT': SecurityAccessLevel.TENANT,
    'reports:CREATE': SecurityAccessLevel.TENANT,
    'reports:WRITE': SecurityAccessLevel.TENANT,
    'reports:DELETE': SecurityAccessLevel.TENANT,
    'reports:SHARE': SecurityAccessLevel.TENANT,
    'desktop-analytics:READ': SecurityAccessLevel.ORGANIZATION,
    'desktop-analytics:EXPORT': SecurityAccessLevel.ORGANIZATION,
    'tenant-administration:READ': SecurityAccessLevel.TENANT,
    'hierarchy:READ': SecurityAccessLevel.TENANT,
    // WP-15.S1: the CEO reads confidential labor rates and project margin; managing
    // them stays with HR and the administrators.
    'labor-rates:READ': SecurityAccessLevel.TENANT,
    // WP-38.S3: the CEO reads downtime across the tenant; recording it stays below.
    'work-downtime:READ': SecurityAccessLevel.TENANT,
    // WP-14.S1: the CEO reads the register and what it cost; keeping it stays below.
    'work-assets:READ': SecurityAccessLevel.TENANT,
    'work-assets:WRITE': SecurityAccessLevel.SELF,
    'access-requests:READ': SecurityAccessLevel.TENANT,
    'access-requests:CREATE': SecurityAccessLevel.SELF,
    'access-requests:APPROVE': SecurityAccessLevel.SELF,
    'access-requests:ASSIGN': SecurityAccessLevel.SELF,
    'clearance:READ': SecurityAccessLevel.TENANT,
    'work-asset-costs:READ': SecurityAccessLevel.TENANT,
    // WP-37.S1: the CEO reads quality figures across the tenant; reviewing stays below.
    'work-quality:READ': SecurityAccessLevel.TENANT,
    // WP-37.S2: the CEO reads incident records across the tenant and reports like anyone.
    'work-incidents:READ': SecurityAccessLevel.TENANT,
    'work-incidents:CREATE': SecurityAccessLevel.SELF,
    'skills:READ': SecurityAccessLevel.TENANT,
    'training:READ': SecurityAccessLevel.TENANT,
    // WP-12.S6: certificates. Everyone reads their own and submits their own; managers read their line.
    'certifications:READ': SecurityAccessLevel.TENANT,
    'development:READ': SecurityAccessLevel.TENANT,

    'competencies:READ': SecurityAccessLevel.TENANT,

    'kpi-definitions:READ': SecurityAccessLevel.TENANT,
    // WP-13.S2: every role reads the notices addressed to it; HR authors them.
    'announcements:READ': SecurityAccessLevel.SELF,
    'knowledge:READ': SecurityAccessLevel.SELF,
    'surveys:READ': SecurityAccessLevel.SELF,
    'surveys:CREATE': SecurityAccessLevel.SELF,
    'service-catalog:READ': SecurityAccessLevel.SELF,
    'service-catalog:CREATE': SecurityAccessLevel.SELF,
    'service-cases:READ': SecurityAccessLevel.SELF,
    'service-cases:CREATE': SecurityAccessLevel.SELF,
    'policy-acknowledgements:READ': SecurityAccessLevel.SELF,
    'policy-acknowledgements:CREATE': SecurityAccessLevel.SELF,
    // WP-07.S1: hiring requisitions.
    'requisitions:READ': SecurityAccessLevel.TENANT,
    'requisitions:APPROVE': SecurityAccessLevel.TENANT,
    'certifications:CREATE': SecurityAccessLevel.SELF,
    'development:CREATE': SecurityAccessLevel.SELF,
    // ITEM-0251 (ADR-0033): READ only. Managing budgets stays with the administrators.
    'project-costs:READ': SecurityAccessLevel.TENANT,
  }),
  /**
   * A manager owns the operational data of their reporting line: they may
   * create, read, write, approve, reject and export within their business unit
   * hierarchy. DELETE is deliberately withheld from every entity — destroying
   * records stays with HR and the administrator roles.
   */
  [ROLE_KEYS.MANAGER]: matrix(SecurityAccessLevel.NONE, {
    'user-preferences:READ': SecurityAccessLevel.SELF,
    'user-preferences:WRITE': SecurityAccessLevel.SELF,
    'tenant-settings-resolved:READ':
      SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'custom-records:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'custom-records:CREATE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'custom-records:WRITE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'employees:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'employees:CREATE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'employees:WRITE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'employees:EXPORT': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'employee-levels:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    // WP-38.S3: a manager records and reviews downtime for their reporting line.
    'work-downtime:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'work-downtime:MANAGE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    // WP-14.S1: a manager keeps and issues equipment within their unit; no cost view.
    'work-assets:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'work-assets:WRITE': SecurityAccessLevel.SELF,
    'work-assets:MANAGE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'work-assets:ASSIGN': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'access-requests:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'access-requests:CREATE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'access-requests:APPROVE': SecurityAccessLevel.SELF,
    'access-requests:ASSIGN': SecurityAccessLevel.SELF,
    'clearance:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    // WP-37.S1: a manager reads and reviews samples of their reporting line; defining
    // rubrics and plans stays with HR and the administrators.
    'work-quality:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'work-quality:APPROVE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    // WP-37.S2: a manager reads their reporting line's incidents and investigates those
    // assigned to them; assigning, verifying and closing stays with HR and administrators.
    'work-incidents:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'work-incidents:WRITE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'work-incidents:CREATE': SecurityAccessLevel.SELF,
    'skills:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'training:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    // WP-12.S6: certificates. Everyone reads their own and submits their own; managers read their line.
    'certifications:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'development:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,

    'competencies:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,

    'kpi-definitions:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    // WP-13.S2: every role reads the notices addressed to it; HR authors them.
    'announcements:READ': SecurityAccessLevel.SELF,
    'knowledge:READ': SecurityAccessLevel.SELF,
    'surveys:READ': SecurityAccessLevel.SELF,
    'surveys:CREATE': SecurityAccessLevel.SELF,
    'service-catalog:READ': SecurityAccessLevel.SELF,
    'service-catalog:CREATE': SecurityAccessLevel.SELF,
    'service-cases:READ': SecurityAccessLevel.SELF,
    'service-cases:CREATE': SecurityAccessLevel.SELF,
    'policy-acknowledgements:READ': SecurityAccessLevel.SELF,
    'policy-acknowledgements:CREATE': SecurityAccessLevel.SELF,
    // WP-07.S1: hiring requisitions.
    'requisitions:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'requisitions:CREATE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'requisitions:APPROVE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'certifications:CREATE': SecurityAccessLevel.SELF,
    'development:CREATE': SecurityAccessLevel.SELF,
    // WP-12.S4: a manager assigns and reviews training for their reporting line.
    'training:ASSIGN': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'attendance:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'attendance:CREATE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'attendance:WRITE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'attendance:APPROVE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'attendance:REJECT': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'attendance:EXPORT': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'timesheets:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'timesheets:CREATE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'timesheets:WRITE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'timesheets:APPROVE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'timesheets:REJECT': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'timesheets:EXPORT': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'leave-requests:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'leave-requests:CREATE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'leave-requests:WRITE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'leave-requests:APPROVE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'leave-requests:REJECT': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    // Closes a gap where a manager could open a team member's record but not
    // the documents attached to it.
    'documents:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'documents:CREATE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'documents:WRITE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'projects:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'projects:CREATE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'projects:WRITE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    // ITEM-0254 (ADR-0034): templates, apply-template and closure on projects the
    // manager runs. Below TENANT, so the service narrows it to projects they manage.
    'project-lifecycle:CREATE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'project-lifecycle:WRITE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    // Read only. A manager reaches no settings mutation route — it holds none
    // of the `settings.update` / `approval-matrices.*` legacy keys those routes
    // also demand — so CREATE/WRITE/DELETE here would have been privilege the
    // role can never legitimately exercise, sitting one missing legacy key away
    // from deleting tenant configuration. The dual permission system is the
    // defence-in-depth; do not widen one half past what the other allows.
    'settings:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'business-trips:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'business-trips:CREATE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'business-trips:WRITE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'business-trips:APPROVE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'business-trips:REJECT': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'payroll-time-inputs:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'payroll-time-inputs:CREATE':
      SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'hierarchy:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'reports:READ': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'reports:CREATE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    'reports:WRITE': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    // No reports:DELETE. The manager role withholds DELETE on every entity by
    // design (rbac-matrix.manager-customizer.spec.ts asserts it). Deleting a
    // report you own does not need it: ReportDefinitionService authorises an
    // owner delete on WRITE + ownership, and requires DELETE only to remove
    // someone else's report.
    'reports:EXPORT': SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    // A manager reads their own desktop activity and nobody else’s. This is an
    // owner decision (EXECPLAN-0030), not an oversight: widening it hands line
    // managers individual workstation telemetry about their reports.
    'desktop-analytics:READ': SecurityAccessLevel.SELF,
  }),
  [ROLE_KEYS.HR]: matrix(SecurityAccessLevel.NONE, {
    'user-preferences:READ': SecurityAccessLevel.SELF,
    'user-preferences:WRITE': SecurityAccessLevel.SELF,
    'tenant-settings-resolved:READ': SecurityAccessLevel.ORGANIZATION,
    'custom-records:READ': SecurityAccessLevel.ORGANIZATION,
    'custom-records:CREATE': SecurityAccessLevel.ORGANIZATION,
    'custom-records:WRITE': SecurityAccessLevel.ORGANIZATION,
    'custom-records:DELETE': SecurityAccessLevel.ORGANIZATION,
    'employees:READ': SecurityAccessLevel.ORGANIZATION,
    'employees:CREATE': SecurityAccessLevel.ORGANIZATION,
    'employees:WRITE': SecurityAccessLevel.ORGANIZATION,
    'employees:DELETE': SecurityAccessLevel.ORGANIZATION,
    'employees:MANAGE': SecurityAccessLevel.ORGANIZATION,
    // HR owns employee records and data migration, so it may export the same
    // rows it can already list. Export reuses the scoped query, so this grants
    // no visibility beyond the read scope above.
    'employees:EXPORT': SecurityAccessLevel.ORGANIZATION,
    'employee-levels:READ': SecurityAccessLevel.ORGANIZATION,
    'employee-levels:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'attendance:READ': SecurityAccessLevel.ORGANIZATION,
    'attendance:CREATE': SecurityAccessLevel.ORGANIZATION,
    'attendance:WRITE': SecurityAccessLevel.ORGANIZATION,
    'attendance:APPROVE': SecurityAccessLevel.ORGANIZATION,
    'attendance:REJECT': SecurityAccessLevel.ORGANIZATION,
    'attendance:IMPORT': SecurityAccessLevel.ORGANIZATION,
    'attendance:EXPORT': SecurityAccessLevel.ORGANIZATION,
    'attendance:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'agent:READ': SecurityAccessLevel.ORGANIZATION,
    'agent:CONFIGURE': SecurityAccessLevel.ORGANIZATION,
    'agent:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'timesheets:READ': SecurityAccessLevel.ORGANIZATION,
    'timesheets:WRITE': SecurityAccessLevel.ORGANIZATION,
    'timesheets:APPROVE': SecurityAccessLevel.ORGANIZATION,
    'timesheets:REJECT': SecurityAccessLevel.ORGANIZATION,
    'timesheets:IMPORT': SecurityAccessLevel.ORGANIZATION,
    'timesheets:EXPORT': SecurityAccessLevel.ORGANIZATION,
    'timesheets:CONFIGURE': SecurityAccessLevel.ORGANIZATION,
    'timesheets:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'leave-requests:READ': SecurityAccessLevel.ORGANIZATION,
    'leave-requests:CREATE': SecurityAccessLevel.ORGANIZATION,
    'leave-requests:WRITE': SecurityAccessLevel.ORGANIZATION,
    'leave-requests:APPROVE': SecurityAccessLevel.ORGANIZATION,
    'leave-requests:REJECT': SecurityAccessLevel.ORGANIZATION,
    'leave-requests:DELETE': SecurityAccessLevel.ORGANIZATION,
    'documents:READ': SecurityAccessLevel.ORGANIZATION,
    'documents:CREATE': SecurityAccessLevel.ORGANIZATION,
    'documents:WRITE': SecurityAccessLevel.ORGANIZATION,
    'settings:READ': SecurityAccessLevel.ORGANIZATION,
    'settings:CREATE': SecurityAccessLevel.ORGANIZATION,
    'settings:WRITE': SecurityAccessLevel.ORGANIZATION,
    'settings:DELETE': SecurityAccessLevel.ORGANIZATION,
    'settings:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'settings:CONFIGURE': SecurityAccessLevel.ORGANIZATION,
    'roles:READ': SecurityAccessLevel.ORGANIZATION,
    'custom-records:IMPORT': SecurityAccessLevel.ORGANIZATION,
    'custom-records:EXPORT': SecurityAccessLevel.ORGANIZATION,
    'custom-records:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'hierarchy:READ': SecurityAccessLevel.ORGANIZATION,
    'hierarchy:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'policies:READ': SecurityAccessLevel.ORGANIZATION,
    'policies:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'benefits:READ': SecurityAccessLevel.ORGANIZATION,
    'benefits:CREATE': SecurityAccessLevel.ORGANIZATION,
    'benefits:WRITE': SecurityAccessLevel.ORGANIZATION,
    'benefits:APPROVE': SecurityAccessLevel.ORGANIZATION,
    'benefits:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'business-trips:READ': SecurityAccessLevel.ORGANIZATION,
    'business-trips:CREATE': SecurityAccessLevel.ORGANIZATION,
    'business-trips:WRITE': SecurityAccessLevel.ORGANIZATION,
    'business-trips:APPROVE': SecurityAccessLevel.ORGANIZATION,
    'business-trips:REJECT': SecurityAccessLevel.ORGANIZATION,
    'business-trips:DELETE': SecurityAccessLevel.ORGANIZATION,
    'tada-policies:READ': SecurityAccessLevel.ORGANIZATION,
    'tada-policies:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'time-payroll-policies:READ': SecurityAccessLevel.ORGANIZATION,
    'time-payroll-policies:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'overtime-policies:READ': SecurityAccessLevel.ORGANIZATION,
    'overtime-policies:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'payroll-time-inputs:READ': SecurityAccessLevel.ORGANIZATION,
    'payroll-time-inputs:CREATE': SecurityAccessLevel.ORGANIZATION,
    'tax-rules:READ': SecurityAccessLevel.ORGANIZATION,
    'tax-rules:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'employee-tax-profiles:READ': SecurityAccessLevel.ORGANIZATION,
    'employee-tax-profiles:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'payroll-gl:READ': SecurityAccessLevel.ORGANIZATION,
    'payroll-gl:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'payroll-journal:READ': SecurityAccessLevel.ORGANIZATION,
    'payroll-journal:CREATE': SecurityAccessLevel.ORGANIZATION,
    'payroll-journal:EXPORT': SecurityAccessLevel.ORGANIZATION,
    'payroll-journal:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'reports:READ': SecurityAccessLevel.ORGANIZATION,
    'reports:CREATE': SecurityAccessLevel.ORGANIZATION,
    'reports:WRITE': SecurityAccessLevel.ORGANIZATION,
    'reports:DELETE': SecurityAccessLevel.ORGANIZATION,
    'reports:SHARE': SecurityAccessLevel.ORGANIZATION,
    'reports:EXPORT': SecurityAccessLevel.ORGANIZATION,
    'desktop-analytics:READ': SecurityAccessLevel.ORGANIZATION,
    'desktop-analytics:EXPORT': SecurityAccessLevel.ORGANIZATION,
    'labor-rates:READ': SecurityAccessLevel.ORGANIZATION,
    'labor-rates:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'work-downtime:READ': SecurityAccessLevel.ORGANIZATION,
    'work-downtime:MANAGE': SecurityAccessLevel.ORGANIZATION,
    // WP-14.S1: HR keeps the register, issues equipment and sees the purchase cost.
    'work-assets:READ': SecurityAccessLevel.ORGANIZATION,
    'work-assets:WRITE': SecurityAccessLevel.SELF,
    'work-assets:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'work-assets:ASSIGN': SecurityAccessLevel.ORGANIZATION,
    'access-requests:READ': SecurityAccessLevel.ORGANIZATION,
    'access-requests:CREATE': SecurityAccessLevel.ORGANIZATION,
    'access-requests:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'access-requests:APPROVE': SecurityAccessLevel.ORGANIZATION,
    'access-requests:ASSIGN': SecurityAccessLevel.ORGANIZATION,
    'clearance:READ': SecurityAccessLevel.ORGANIZATION,
    'clearance:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'clearance:APPROVE': SecurityAccessLevel.ORGANIZATION,
    'work-asset-costs:READ': SecurityAccessLevel.ORGANIZATION,
    'work-asset-costs:WRITE': SecurityAccessLevel.ORGANIZATION,
    'work-quality:READ': SecurityAccessLevel.ORGANIZATION,
    'work-quality:APPROVE': SecurityAccessLevel.ORGANIZATION,
    'work-quality:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'work-incidents:READ': SecurityAccessLevel.ORGANIZATION,
    'work-incidents:WRITE': SecurityAccessLevel.ORGANIZATION,
    'work-incidents:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'work-incidents:CREATE': SecurityAccessLevel.SELF,
    // WP-12.S1: HR owns the skill catalogue, the scale and the legacy mapping.
    'skills:READ': SecurityAccessLevel.ORGANIZATION,
    'training:READ': SecurityAccessLevel.ORGANIZATION,
    // WP-12.S6: certificates. Everyone reads their own and submits their own; managers read their line.
    'certifications:READ': SecurityAccessLevel.ORGANIZATION,
    'development:READ': SecurityAccessLevel.ORGANIZATION,

    'competencies:READ': SecurityAccessLevel.ORGANIZATION,

    'kpi-definitions:READ': SecurityAccessLevel.ORGANIZATION,
    // WP-13.S2: every role reads the notices addressed to it; HR authors them.
    'announcements:READ': SecurityAccessLevel.ORGANIZATION,
    'knowledge:READ': SecurityAccessLevel.ORGANIZATION,
    'surveys:READ': SecurityAccessLevel.ORGANIZATION,
    'surveys:CREATE': SecurityAccessLevel.ORGANIZATION,
    'service-catalog:READ': SecurityAccessLevel.ORGANIZATION,
    'service-catalog:CREATE': SecurityAccessLevel.ORGANIZATION,
    'service-cases:READ': SecurityAccessLevel.ORGANIZATION,
    'service-cases:CREATE': SecurityAccessLevel.ORGANIZATION,
    'service-cases:WRITE': SecurityAccessLevel.ORGANIZATION,
    'service-cases:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'service-catalog:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'policy-acknowledgements:READ': SecurityAccessLevel.ORGANIZATION,
    'policy-acknowledgements:CREATE': SecurityAccessLevel.ORGANIZATION,
    'announcements:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'knowledge:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'surveys:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'surveys:EXPORT': SecurityAccessLevel.ORGANIZATION,
    // WP-07.S1: hiring requisitions.
    'requisitions:READ': SecurityAccessLevel.ORGANIZATION,
    'requisitions:CREATE': SecurityAccessLevel.ORGANIZATION,
    'requisitions:APPROVE': SecurityAccessLevel.ORGANIZATION,
    'requisitions:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'certifications:CREATE': SecurityAccessLevel.ORGANIZATION,
    'development:CREATE': SecurityAccessLevel.ORGANIZATION,
    'certifications:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'development:MANAGE': SecurityAccessLevel.ORGANIZATION,

    'competencies:MANAGE': SecurityAccessLevel.ORGANIZATION,

    'kpi-definitions:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'kpi-definitions:ASSIGN': SecurityAccessLevel.ORGANIZATION,
    'skills:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'training:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'training:ASSIGN': SecurityAccessLevel.ORGANIZATION,
  }),
  [ROLE_KEYS.RECRUITER]: matrix(SecurityAccessLevel.NONE, {
    // WP-37.S2: any employee may report an incident or hazard.
    'work-incidents:CREATE': SecurityAccessLevel.SELF,
    // WP-14.S1: an employee reads (only) the assets they hold.
    'work-assets:READ': SecurityAccessLevel.SELF,
    'work-assets:WRITE': SecurityAccessLevel.SELF,
    'access-requests:READ': SecurityAccessLevel.SELF,
    'access-requests:CREATE': SecurityAccessLevel.SELF,
    'access-requests:APPROVE': SecurityAccessLevel.SELF,
    'access-requests:ASSIGN': SecurityAccessLevel.SELF,
    'clearance:READ': SecurityAccessLevel.SELF,
    'skills:READ': SecurityAccessLevel.SELF,
    'training:READ': SecurityAccessLevel.SELF,
    // WP-12.S6: certificates. Everyone reads their own and submits their own; managers read their line.
    'certifications:READ': SecurityAccessLevel.SELF,
    'development:READ': SecurityAccessLevel.SELF,

    'competencies:READ': SecurityAccessLevel.SELF,

    'kpi-definitions:READ': SecurityAccessLevel.SELF,
    // WP-13.S2: every role reads the notices addressed to it; HR authors them.
    'announcements:READ': SecurityAccessLevel.SELF,
    'knowledge:READ': SecurityAccessLevel.SELF,
    'surveys:READ': SecurityAccessLevel.SELF,
    'surveys:CREATE': SecurityAccessLevel.SELF,
    'service-catalog:READ': SecurityAccessLevel.SELF,
    'service-catalog:CREATE': SecurityAccessLevel.SELF,
    'service-cases:READ': SecurityAccessLevel.SELF,
    'service-cases:CREATE': SecurityAccessLevel.SELF,
    'policy-acknowledgements:READ': SecurityAccessLevel.SELF,
    'policy-acknowledgements:CREATE': SecurityAccessLevel.SELF,
    // WP-07.S1: hiring requisitions.
    'requisitions:READ': SecurityAccessLevel.ORGANIZATION,
    'requisitions:CREATE': SecurityAccessLevel.SELF,
    'certifications:CREATE': SecurityAccessLevel.SELF,
    'development:CREATE': SecurityAccessLevel.SELF,
    // A recruiter reaches the Reports workspace, but every row it returns is
    // still scoped by the data source’s own entity (candidates, employees,
    // attendance...), so this widens the surface, never the data.
    'reports:READ': SecurityAccessLevel.BUSINESS_UNIT,
    'desktop-analytics:READ': SecurityAccessLevel.SELF,
    'user-preferences:READ': SecurityAccessLevel.SELF,
    'user-preferences:WRITE': SecurityAccessLevel.SELF,
    'tenant-settings-resolved:READ': SecurityAccessLevel.BUSINESS_UNIT,
    'custom-records:READ': SecurityAccessLevel.BUSINESS_UNIT,
    'custom-records:CREATE': SecurityAccessLevel.BUSINESS_UNIT,
    'custom-records:WRITE': SecurityAccessLevel.BUSINESS_UNIT,
    'candidates:READ': SecurityAccessLevel.BUSINESS_UNIT,
    'candidates:CREATE': SecurityAccessLevel.BUSINESS_UNIT,
    'candidates:WRITE': SecurityAccessLevel.BUSINESS_UNIT,
    'jobs:READ': SecurityAccessLevel.BUSINESS_UNIT,
    'jobs:CREATE': SecurityAccessLevel.BUSINESS_UNIT,
    'jobs:WRITE': SecurityAccessLevel.BUSINESS_UNIT,
    'onboarding:READ': SecurityAccessLevel.BUSINESS_UNIT,
    'onboarding:CREATE': SecurityAccessLevel.BUSINESS_UNIT,
    'onboarding:WRITE': SecurityAccessLevel.BUSINESS_UNIT,
    'documents:READ': SecurityAccessLevel.BUSINESS_UNIT,
    'documents:CREATE': SecurityAccessLevel.BUSINESS_UNIT,
    'hierarchy:READ': SecurityAccessLevel.BUSINESS_UNIT,
  }),
  [ROLE_KEYS.PAYROLL_MANAGER]: matrix(SecurityAccessLevel.NONE, {
    // WP-37.S2: any employee may report an incident or hazard.
    'work-incidents:CREATE': SecurityAccessLevel.SELF,
    // WP-14.S1: an employee reads (only) the assets they hold.
    'work-assets:READ': SecurityAccessLevel.SELF,
    'work-assets:WRITE': SecurityAccessLevel.SELF,
    'access-requests:READ': SecurityAccessLevel.SELF,
    'access-requests:CREATE': SecurityAccessLevel.SELF,
    'access-requests:APPROVE': SecurityAccessLevel.SELF,
    'access-requests:ASSIGN': SecurityAccessLevel.SELF,
    'clearance:READ': SecurityAccessLevel.SELF,
    'skills:READ': SecurityAccessLevel.SELF,
    'training:READ': SecurityAccessLevel.SELF,
    // WP-12.S6: certificates. Everyone reads their own and submits their own; managers read their line.
    'certifications:READ': SecurityAccessLevel.SELF,
    'development:READ': SecurityAccessLevel.SELF,

    'competencies:READ': SecurityAccessLevel.SELF,

    'kpi-definitions:READ': SecurityAccessLevel.SELF,
    // WP-13.S2: every role reads the notices addressed to it; HR authors them.
    'announcements:READ': SecurityAccessLevel.SELF,
    'knowledge:READ': SecurityAccessLevel.SELF,
    'surveys:READ': SecurityAccessLevel.SELF,
    'surveys:CREATE': SecurityAccessLevel.SELF,
    'service-catalog:READ': SecurityAccessLevel.SELF,
    'service-catalog:CREATE': SecurityAccessLevel.SELF,
    'service-cases:READ': SecurityAccessLevel.SELF,
    'service-cases:CREATE': SecurityAccessLevel.SELF,
    'service-cases:WRITE': SecurityAccessLevel.SELF,
    'policy-acknowledgements:READ': SecurityAccessLevel.SELF,
    'policy-acknowledgements:CREATE': SecurityAccessLevel.SELF,
    'certifications:CREATE': SecurityAccessLevel.SELF,
    'development:CREATE': SecurityAccessLevel.SELF,
    // Own documents only. Every role that signs in to the tenant app can load the
    // tenant logo, which is served through the documents route (DP-QA-016); this
    // was the one role holding no documents access at all.
    'documents:READ': SecurityAccessLevel.SELF,
    'user-preferences:READ': SecurityAccessLevel.SELF,
    'user-preferences:WRITE': SecurityAccessLevel.SELF,
    'tenant-settings-resolved:READ': SecurityAccessLevel.ORGANIZATION,
    'custom-records:READ': SecurityAccessLevel.ORGANIZATION,
    'custom-records:CREATE': SecurityAccessLevel.ORGANIZATION,
    'custom-records:WRITE': SecurityAccessLevel.ORGANIZATION,
    'custom-records:DELETE': SecurityAccessLevel.ORGANIZATION,
    'employees:READ': SecurityAccessLevel.ORGANIZATION,
    'timesheets:READ': SecurityAccessLevel.ORGANIZATION,
    'timesheets:EXPORT': SecurityAccessLevel.ORGANIZATION,
    'timesheets:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'payroll:READ': SecurityAccessLevel.ORGANIZATION,
    'payroll:CREATE': SecurityAccessLevel.ORGANIZATION,
    'payroll:WRITE': SecurityAccessLevel.ORGANIZATION,
    'payroll:IMPORT': SecurityAccessLevel.ORGANIZATION,
    'payroll:EXPORT': SecurityAccessLevel.ORGANIZATION,
    'payroll:APPROVE': SecurityAccessLevel.ORGANIZATION,
    'payroll:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'payroll-calendars:READ': SecurityAccessLevel.ORGANIZATION,
    'payroll-calendars:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'payroll-periods:READ': SecurityAccessLevel.ORGANIZATION,
    'payroll-periods:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'payroll-runs:READ': SecurityAccessLevel.ORGANIZATION,
    'payroll-runs:CREATE': SecurityAccessLevel.ORGANIZATION,
    'payroll-runs:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'payroll-runs:DELETE': SecurityAccessLevel.ORGANIZATION,
    'payroll-runs:CONFIGURE': SecurityAccessLevel.ORGANIZATION,
    'payslips:READ': SecurityAccessLevel.ORGANIZATION,
    'payslips:CREATE': SecurityAccessLevel.ORGANIZATION,
    'payslips:APPROVE': SecurityAccessLevel.ORGANIZATION,
    'payslips:DELETE': SecurityAccessLevel.ORGANIZATION,
    'payslips:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'claim-types:READ': SecurityAccessLevel.ORGANIZATION,
    'claim-types:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'claims:READ': SecurityAccessLevel.ORGANIZATION,
    'claims:CREATE': SecurityAccessLevel.ORGANIZATION,
    'claims:WRITE': SecurityAccessLevel.ORGANIZATION,
    'claims:APPROVE': SecurityAccessLevel.ORGANIZATION,
    'claims:REJECT': SecurityAccessLevel.ORGANIZATION,
    'claims:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'benefits:READ': SecurityAccessLevel.ORGANIZATION,
    'benefits:CREATE': SecurityAccessLevel.ORGANIZATION,
    'benefits:WRITE': SecurityAccessLevel.ORGANIZATION,
    'benefits:APPROVE': SecurityAccessLevel.ORGANIZATION,
    'benefits:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'loans:READ': SecurityAccessLevel.ORGANIZATION,
    'loans:CREATE': SecurityAccessLevel.ORGANIZATION,
    'loans:WRITE': SecurityAccessLevel.ORGANIZATION,
    'loans:APPROVE': SecurityAccessLevel.ORGANIZATION,
    'loans:REJECT': SecurityAccessLevel.ORGANIZATION,
    'loans:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'employee-bank-accounts:READ': SecurityAccessLevel.ORGANIZATION,
    'employee-bank-accounts:CREATE': SecurityAccessLevel.ORGANIZATION,
    'employee-bank-accounts:WRITE': SecurityAccessLevel.ORGANIZATION,
    'employee-bank-accounts:APPROVE': SecurityAccessLevel.ORGANIZATION,
    'business-trips:READ': SecurityAccessLevel.ORGANIZATION,
    'business-trips:CREATE': SecurityAccessLevel.ORGANIZATION,
    'business-trips:WRITE': SecurityAccessLevel.ORGANIZATION,
    'business-trips:APPROVE': SecurityAccessLevel.ORGANIZATION,
    'business-trips:REJECT': SecurityAccessLevel.ORGANIZATION,
    'business-trips:DELETE': SecurityAccessLevel.ORGANIZATION,
    'business-trips:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'tada-policies:READ': SecurityAccessLevel.ORGANIZATION,
    'tada-policies:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'time-payroll-policies:READ': SecurityAccessLevel.ORGANIZATION,
    'time-payroll-policies:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'overtime-policies:READ': SecurityAccessLevel.ORGANIZATION,
    'overtime-policies:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'payroll-time-inputs:READ': SecurityAccessLevel.ORGANIZATION,
    'payroll-time-inputs:CREATE': SecurityAccessLevel.ORGANIZATION,
    'tax-rules:READ': SecurityAccessLevel.ORGANIZATION,
    'tax-rules:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'employee-tax-profiles:READ': SecurityAccessLevel.ORGANIZATION,
    'employee-tax-profiles:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'payroll-gl:READ': SecurityAccessLevel.ORGANIZATION,
    'payroll-gl:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'payroll-journal:READ': SecurityAccessLevel.ORGANIZATION,
    'payroll-journal:CREATE': SecurityAccessLevel.ORGANIZATION,
    'payroll-journal:EXPORT': SecurityAccessLevel.ORGANIZATION,
    'pay-components:READ': SecurityAccessLevel.ORGANIZATION,
    'pay-components:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'compensation:READ': SecurityAccessLevel.ORGANIZATION,
    'compensation:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'policies:READ': SecurityAccessLevel.ORGANIZATION,
    'policies:MANAGE': SecurityAccessLevel.ORGANIZATION,
    'reports:READ': SecurityAccessLevel.ORGANIZATION,
    'reports:EXPORT': SecurityAccessLevel.ORGANIZATION,
    'hierarchy:READ': SecurityAccessLevel.ORGANIZATION,
  }),
  [ROLE_KEYS.EMPLOYEE]: matrix(SecurityAccessLevel.NONE, {
    // Own desktop activity only. An employee gets no Reports workspace: the
    // navigation entry is hidden for self-service users and reports:READ stays
    // NONE.
    'desktop-analytics:READ': SecurityAccessLevel.SELF,
    'user-preferences:READ': SecurityAccessLevel.SELF,
    'user-preferences:WRITE': SecurityAccessLevel.SELF,
    'tenant-settings-resolved:READ': SecurityAccessLevel.SELF,
    'custom-records:READ': SecurityAccessLevel.SELF,
    'custom-records:CREATE': SecurityAccessLevel.SELF,
    'custom-records:WRITE': SecurityAccessLevel.SELF,
    'custom-records:DELETE': SecurityAccessLevel.SELF,
    'employees:READ': SecurityAccessLevel.SELF,
    'employees:WRITE': SecurityAccessLevel.SELF,
    'attendance:READ': SecurityAccessLevel.SELF,
    'attendance:CREATE': SecurityAccessLevel.SELF,
    'timesheets:READ': SecurityAccessLevel.SELF,
    'timesheets:CREATE': SecurityAccessLevel.SELF,
    'timesheets:WRITE': SecurityAccessLevel.SELF,
    'leave-requests:READ': SecurityAccessLevel.SELF,
    'leave-requests:CREATE': SecurityAccessLevel.SELF,
    'documents:READ': SecurityAccessLevel.SELF,
    'documents:CREATE': SecurityAccessLevel.SELF,
    'projects:READ': SecurityAccessLevel.SELF,
    'business-trips:READ': SecurityAccessLevel.SELF,
    'business-trips:CREATE': SecurityAccessLevel.SELF,
    'business-trips:DELETE': SecurityAccessLevel.SELF,
    'hierarchy:READ': SecurityAccessLevel.SELF,
    // Reports their own downtime for review; the service refuses any other person.
    'work-downtime:CREATE': SecurityAccessLevel.SELF,
    // WP-37.S2: any employee may report an incident or hazard.
    'work-incidents:CREATE': SecurityAccessLevel.SELF,
    // WP-14.S1: an employee reads (only) the assets they hold.
    'work-assets:READ': SecurityAccessLevel.SELF,
    'work-assets:WRITE': SecurityAccessLevel.SELF,
    'access-requests:READ': SecurityAccessLevel.SELF,
    'access-requests:CREATE': SecurityAccessLevel.SELF,
    'access-requests:APPROVE': SecurityAccessLevel.SELF,
    'access-requests:ASSIGN': SecurityAccessLevel.SELF,
    'clearance:READ': SecurityAccessLevel.SELF,
    'skills:READ': SecurityAccessLevel.SELF,
    'training:READ': SecurityAccessLevel.SELF,
    // WP-12.S6: certificates. Everyone reads their own and submits their own; managers read their line.
    'certifications:READ': SecurityAccessLevel.SELF,
    'development:READ': SecurityAccessLevel.SELF,

    'competencies:READ': SecurityAccessLevel.SELF,

    'kpi-definitions:READ': SecurityAccessLevel.SELF,
    // WP-13.S2: every role reads the notices addressed to it; HR authors them.
    'announcements:READ': SecurityAccessLevel.SELF,
    'knowledge:READ': SecurityAccessLevel.SELF,
    'surveys:READ': SecurityAccessLevel.SELF,
    'surveys:CREATE': SecurityAccessLevel.SELF,
    'service-catalog:READ': SecurityAccessLevel.SELF,
    'service-catalog:CREATE': SecurityAccessLevel.SELF,
    'service-cases:READ': SecurityAccessLevel.SELF,
    'service-cases:CREATE': SecurityAccessLevel.SELF,
    'policy-acknowledgements:READ': SecurityAccessLevel.SELF,
    'policy-acknowledgements:CREATE': SecurityAccessLevel.SELF,
    'certifications:CREATE': SecurityAccessLevel.SELF,
    'development:CREATE': SecurityAccessLevel.SELF,
    // Self-service download of the desktop agent, and the authenticated
    // update-feed the installed agent checks (TASK-0025). The AGENT read
    // privilege pairs with the `appDownloads.read` legacy key granted below;
    // both are required by the download and feed routes. This deliberately does
    // NOT grant agent settings management, which stays on its own keys.
    'agent:READ': SecurityAccessLevel.SELF,
  }),
};

/**
 * Data Management is a cross-cutting tool rather than an entity, so its
 * permissions are granted here instead of through the entity x privilege
 * matrix. Holding these allows use of the importer; each row is still checked
 * against the target module's own create and update permissions.
 */
const DATA_MANAGEMENT_PERMISSION_KEYS: string[] = [
  'data-management.view',
  'data-management.template.download',
  'data-management.import.validate',
  'data-management.import.execute',
  'data-management.export',
  'data-management.jobs.readAll',
  'data-management.import.retry',
  'data-management.import.cancel',
  'data-management.mappings.manage',
];

export const SYSTEM_ROLE_MISC_PERMISSIONS: Record<SystemRoleKey, string[]> = {
  [ROLE_KEYS.GLOBAL_ADMIN]: [
    ...DATA_MANAGEMENT_PERMISSION_KEYS,
    'recruitment.advance',
    ...MISC_PERMISSION_DEFINITIONS.map((permission) => permission.key),
    'roster.read',
    'roster.manage',
    'roster.exception',
    'approvals.read',
    'timeline.read',
    'inbox.archive',
    'inbox.dismiss',
    'inbox.markRead',
    'inbox.read',
    'notifications.read',
  ],
  [ROLE_KEYS.SYSTEM_ADMIN]: [
    ...DATA_MANAGEMENT_PERMISSION_KEYS,
    'recruitment.advance',
    ...MISC_PERMISSION_DEFINITIONS.map((permission) => permission.key).filter(
      (key) => key !== MISC_PERMISSION_KEYS.SUPPORT_IMPERSONATE,
    ),
    // ITEM-0254 (ADR-0034): the administrator held none of the work keys, so the
    // routes that demand them (apply-template, closure) worked only through the
    // elevated-role bypass. Held explicitly now, so the role editor and any
    // check that does not apply the bypass tell the truth.
    'work-items.read',
    'work-items.write',
    'roster.read',
    'roster.manage',
    'roster.exception',
    'approvals.read',
    'timeline.read',
    'inbox.archive',
    'inbox.dismiss',
    'inbox.markRead',
    'inbox.read',
    'notifications.read',
  ],
  [ROLE_KEYS.SYSTEM_CUSTOMIZER]: [
    MISC_PERMISSION_KEYS.CUSTOMIZATION_ACCESS,
    MISC_PERMISSION_KEYS.CUSTOMIZATION_PUBLISH,
    MISC_PERMISSION_KEYS.CUSTOMIZATION_MODULES_READ,
    MISC_PERMISSION_KEYS.CUSTOMIZATION_MODULES_MANAGE,
    MISC_PERMISSION_KEYS.CUSTOMIZATION_FIELDS_MANAGE,
    MISC_PERMISSION_KEYS.CUSTOMIZATION_FORMS_MANAGE,
    MISC_PERMISSION_KEYS.CUSTOMIZATION_VIEWS_MANAGE,
    MISC_PERMISSION_KEYS.CUSTOMIZATION_CHOICE_LISTS_MANAGE,
    MISC_PERMISSION_KEYS.CUSTOMIZATION_RELATIONSHIPS_MANAGE,
    MISC_PERMISSION_KEYS.CUSTOMIZATION_ACTION_BARS_MANAGE,
    MISC_PERMISSION_KEYS.CUSTOMIZATION_PACKAGES_MANAGE,
    MISC_PERMISSION_KEYS.CUSTOMIZATION_PACKAGES_RELEASE,
    MISC_PERMISSION_KEYS.CUSTOMIZATION_PACKAGES_IMPORT,
    MISC_PERMISSION_KEYS.CUSTOMIZATION_PACKAGES_UNINSTALL,
    // ITEM-0248 (ADR-0032): the role that owns ALM packaging also owns the work
    // components a package carries, so one seeded role can add them to a package.
    'work-profiles.read',
    'work-profiles.manage',
    'work-queues.read',
    'work-queues.manage',
    MISC_PERMISSION_KEYS.CUSTOMIZATION_PUBLISH_CENTER_READ,
    MISC_PERMISSION_KEYS.CUSTOMIZATION_IMPORT_PREVIEW,
    MISC_PERMISSION_KEYS.CUSTOMIZATION_EXPORT,
    // Table, column and form customization belongs to this role alone. The
    // endpoints require these granular keys, which no role previously held.
    'customization.tables.read',
    'customization.tables.update',
    'customization.columns.read',
    'customization.columns.create',
    'customization.columns.update',
    'customization.columns.delete',
    'customization.forms.read',
    'customization.forms.create',
    'customization.forms.update',
    'customization.forms.delete',
    'inbox.archive',
    'inbox.dismiss',
    'inbox.markRead',
    'inbox.read',
    'notifications.read',
  ],
  [ROLE_KEYS.CEO]: [
    'work-items.read',
    'work-queues.read',
    'contributions.read',
    'daily-updates.read',
    'roster.read',
    // `dashboard.view` gates GET /employees/me/context and /dashboard/summary, so every
    // role that signs in to the tenant app needs it (DP-QA-002). It is listed in
    // BASE_ROLE_PERMISSION_KEYS, but nothing in production reads that map, so
    // provisioning never wrote it and non-admin roles got 403 on their own profile.
    'dashboard.view',
    MISC_PERMISSION_KEYS.AUDIT_VIEW,
    MISC_PERMISSION_KEYS.REPORTS_EXPORT,
    MISC_PERMISSION_KEYS.BILLING_VIEW,
    'inbox.archive',
    'inbox.dismiss',
    'inbox.markRead',
    'inbox.read',
    'notifications.read',
  ],
  [ROLE_KEYS.MANAGER]: [
    'dashboard.view',
    // Rosters inside their reach; a governed exception stays with HR (WP-09.S3).
    'roster.read',
    'roster.manage',
    'work-items.read',
    'work-items.write',
    'work-queues.read',
    'contributions.read',
    'contributions.write',
    'contributions.verify',
    'daily-updates.read',
    'daily-updates.write',
    'daily-updates.acknowledge',
    MISC_PERMISSION_KEYS.REPORTS_EXPORT,
    'approvals.readAssigned',
    'attendance.correction.create',
    'attendance.correction.readOwn',
    'attendance.correction.readTeam',
    'attendance.correction.approve',
    'attendance.correction.reject',
    'leave-requests.cancel',
    // A manager already approves and rejects timesheets; without this it could
    // not list the team timesheets it is being asked to action.
    'timesheets.read.team',
    'timesheets.template.export',
    'loans.approve',
    'loans.reject',
    'inbox.archive',
    'inbox.dismiss',
    'inbox.markRead',
    'inbox.read',
    'notifications.read',
  ],
  [ROLE_KEYS.HR]: [
    'dashboard.view',
    'timesheets.submit',
    'timesheets.withdraw',
    // BUG-4456 (owner decision 2026-11-20): HR owns employee files. The upload
    // route checks this key *after* employee-record access resolves to
    // HR_MANAGE, so tenant and employee-level scope still apply; this only stops
    // the key itself being the reason HR is refused. Delete stays admin-only.
    // Reading is the other half: download and view check employees.documents.read
    // under the same HR_MANAGE gate, so an upload HR could not open again would
    // be a half-grant.
    'employees.documents.read',
    'employees.documents.upload',
    ...DATA_MANAGEMENT_PERMISSION_KEYS,
    MISC_PERMISSION_KEYS.TENANT_SETTINGS_MANAGE,
    MISC_PERMISSION_KEYS.AUDIT_VIEW,
    // The audit endpoints check audit.read; audit.view is a near-duplicate key
    // that nothing enforces, so holding it alone left the audit pages denied.
    'audit.read',
    // The payroll banking, regions and subscription settings pages are offered
    // to HR through settings.read; reading their data needs this key too.
    // Update is deliberately withheld: payroll owns changing those values.
    'payroll.settings.read',
    'banks.read',
    MISC_PERMISSION_KEYS.REPORTS_EXPORT,
    MISC_PERMISSION_KEYS.ORGANIZATION_MANAGE,
    'approvals.read',
    // HR owns approval routing for leave and timesheets, and the settings
    // navigation offers this page to them. Without these the page 403s.
    'approval-matrices.read',
    'approval-matrices.create',
    'approval-matrices.update',
    'approval-matrices.delete',
    'attendance.correction.manage',
    'attendance.integration.manage',
    // Attendance Integration Platform. HR owns the Settings > Integrations
    // area, so it gets the full read/manage pair for everything inside it —
    // including gateways, because an integration that needs a local gateway
    // dead-ends if the role that configures it cannot create one.
    //
    // `appDownloads.manage` is deliberately absent: publishing a DijiPeople
    // application release is a platform action, not a tenant one. Global
    // Administrator and System Administrator reach everything regardless, via
    // hasElevatedTenantRole.
    'integrations.read',
    'integrations.manage',
    'attendanceDevices.read',
    'attendanceDevices.manage',
    'attendanceMappings.read',
    'attendanceMappings.manage',
    'attendanceProvisioning.read',
    'attendanceProvisioning.manage',
    'gateways.read',
    'gateways.manage',
    'appDownloads.read',
    'leave-requests.cancel',
    // HR owns the People and Leave configuration screens. These endpoint
    // permissions existed but were granted to no role, so the pages they back
    // were reachable only by the administrator bypass.
    'leave-types.read',
    'leave-types.create',
    'leave-types.update',
    'leave-policies.read',
    'leave-policies.create',
    'leave-policies.update',
    'leave-policy-assignments.read',
    'leave-policy-assignments.create',
    'leave-policy-assignments.update',
    'leave-policy-assignments.delete',
    'departments.read',
    'departments.create',
    'departments.update',
    'designations.read',
    'designations.create',
    'designations.update',
    'locations.read',
    'locations.create',
    'locations.update',
    'employment-types.read',
    'employment-types.manage',
    'work-profiles.read',
    'work-profiles.manage',
    'work-items.read',
    'work-items.write',
    'work-queues.read',
    'work-queues.manage',
    'contributions.read',
    'contributions.write',
    'contributions.verify',
    'daily-updates.read',
    'daily-updates.write',
    'daily-updates.acknowledge',
    'daily-updates.manage',
    'roster.read',
    'roster.manage',
    'roster.exception',
    'documents.categories.manage',
    'documents.types.manage',
    'hierarchy.read',
    'timeline.read',
    'payslips.download',
    'inbox.archive',
    'inbox.dismiss',
    'inbox.markRead',
    'inbox.read',
    'notifications.read',
  ],
  [ROLE_KEYS.PAYROLL_MANAGER]: [
    'dashboard.view',
    MISC_PERMISSION_KEYS.REPORTS_EXPORT,
    'approvals.read',
    'approvals.readAssigned',
    'timesheets.read.payroll',
    'timesheets.override',
    'benefits.read-sensitive',
    'benefits.consume',
    'payroll-operations.dashboard',
    'payroll-exceptions.read',
    'payroll-exceptions.export',
    'payroll-runs.delete',
    'payroll-runs.finalize',
    'payroll-bank-export.generate',
    'payroll-runs.disburse',
    'payroll-journal.manage',
    'payslips.deliver',
    'payslips.download',
    // Backs the payroll banking, regions and subscription settings pages, which
    // the navigation already offers to this role.
    'payroll.settings.read',
    'payroll.settings.update',
    'payroll.finalize',
    'banks.read',
    'banks.manage',
    'timesheets.read.team',
    'timesheets.payroll.handoff',
    'inbox.archive',
    'inbox.dismiss',
    'inbox.markRead',
    'inbox.read',
    'notifications.read',
  ],
  [ROLE_KEYS.RECRUITER]: [
    'dashboard.view',
    // `PATCH /applications/:id/stage` demands this, and it was granted to no
    // role at all (it sat on the wiring invariant's admin-only list), so a
    // recruiter could create candidates and applications but never move one
    // from Screening to Interview — the core act of the role. It rides with
    // `candidates:WRITE`, which the recruiter already holds.
    'recruitment.advance',
    'inbox.archive',
    'inbox.dismiss',
    'inbox.markRead',
    'inbox.read',
    'notifications.read',
  ],
  [ROLE_KEYS.EMPLOYEE]: [
    'dashboard.view',
    // Your own work and your own evidence. What else you reach is decided in the
    // service by your access level on employees (SELF for an employee).
    'work-items.read',
    'work-items.write',
    'work-queues.read',
    'contributions.read',
    'contributions.write',
    'daily-updates.read',
    'daily-updates.write',
    // Their own roster, and the swap and claim actions on their own records; the
    // service decides by employee identity, so this is no wider than reading.
    'roster.read',
    // Routes demand these and BASE_ROLE_PERMISSION_KEYS said employees hold them,
    // but nothing granted them, so no employee could submit a timesheet (found
    // when the wiring invariant stopped trusting that map).
    'timesheets.submit',
    'timesheets.withdraw',
    'approvals.readOwn',
    'attendance.checkin',
    'attendance.checkout',
    // Self-service corrections: an employee must be able to see the request
    // they submitted, otherwise the flow ends with no visible status.
    'attendance.correction.create',
    'attendance.correction.readOwn',
    'attendance.correction.cancel',
    // Withdrawing a request you submitted is self-service. The service still
    // enforces that only your own pending requests can be cancelled.
    'leave-requests.cancel',
    'hierarchy.read',
    'inbox.archive',
    'inbox.dismiss',
    'inbox.markRead',
    'inbox.read',
    'notifications.read',
    'timeline.read',
    'loans.read-own',
    'loans.create',
    'employee-bank-accounts.read-own',
    'benefits.read-own',
    'payslips.read-own',
    'payslips.download',
    // Self-service desktop-agent download and the agent's own update-feed
    // access (TASK-0025). Pairs with the AGENT read privilege above.
    'appDownloads.read',
  ],
};

export const SECURITY_ACCESS_LEVEL_WEIGHT: Record<SecurityAccessLevel, number> =
  {
    NONE: 0,
    SELF: 1,
    USER: 1,
    TEAM: 2,
    BUSINESS_UNIT: 2,
    PARENT_CHILD_BUSINESS_UNIT: 3,
    PARENT_CHILD_BUSINESS_UNITS: 3,
    ORGANIZATION: 4,
    TENANT: 5,
  };

export function legacyRoleAccessLevelToSecurityAccessLevel(
  accessLevel: RoleAccessLevel,
) {
  switch (accessLevel) {
    case RoleAccessLevel.TENANT:
      return SecurityAccessLevel.TENANT;
    case RoleAccessLevel.ORGANIZATION:
      return SecurityAccessLevel.ORGANIZATION;
    case RoleAccessLevel.PARENT_BU:
      return SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNITS;
    case RoleAccessLevel.BUSINESS_UNIT:
      return SecurityAccessLevel.BUSINESS_UNIT;
    case RoleAccessLevel.USER:
    default:
      return SecurityAccessLevel.SELF;
  }
}

export function matrixPrivilegeToPermissionKey(
  entityKey: string,
  privilege: SecurityPrivilege,
) {
  const normalizedPrivilege = privilege.toLowerCase();

  const explicit: Record<string, string> = {
    'tenant-settings-resolved:read': 'tenant-settings.resolved.read',
    'hierarchy:read': 'hierarchy.read',
    'hierarchy:write': 'hierarchy.update',
    'hierarchy:manage': 'hierarchy.update',
    // WP-37.S1: the review act is named for what it is, not for the matrix action.
    'work-quality:approve': 'work-quality.review',
    // WP-37.S2: named for the act, not the matrix action.
    // WP-12.S6: recording your own certificate is a submission.
    'certifications:create': 'certifications.submit',
    // WP-12.S8: putting yourself forward or drafting your own plan is a submission.
    'development:create': 'development.submit',
    // WP-07.S1: named for the act, under the recruitment family.
    'requisitions:read': 'recruitment.requisition.read',
    'requisitions:create': 'recruitment.requisition.create',
    'requisitions:approve': 'recruitment.requisition.approve',
    'requisitions:manage': 'recruitment.requisition.manage',
    // WP-13.S3: acknowledging is the act; the matrix CREATE is only its carrier.
    'policy-acknowledgements:create': 'policy-acknowledgements.acknowledge',
    // WP-13.S4: requesting is the act; the matrix CREATE is only its carrier.
    'service-catalog:create': 'service-catalog.request',
    // WP-13.S5: answering on your own case and working a queue are named for the act.
    'service-cases:create': 'service-cases.respond',
    'service-cases:write': 'service-cases.handle',
    // WP-13.S8: answering and reading results are named for the act; the matrix CREATE and EXPORT only carry them.
    'surveys:create': 'surveys.respond',
    'surveys:export': 'surveys.results',
    'work-incidents:create': 'work-incidents.report',
    'work-incidents:write': 'work-incidents.investigate',
    // Self-reported downtime: named for the act, not the matrix action.
    'work-downtime:create': 'work-downtime.report',
    // WP-14.S2: named for the act, not the matrix action.
    'work-assets:write': 'work-assets.acknowledge',
    // WP-31.S1: the entity is kpi-definitions; the legacy family is kpi.
    'kpi-definitions:read': 'kpi.read',
    'kpi-definitions:manage': 'kpi.manage',
    'kpi-definitions:assign': 'kpi.assign',
    // WP-14.S3: named for the act.
    'access-requests:create': 'access-requests.request',
    'access-requests:assign': 'access-requests.provision',
    // WP-14.S4: named for the act.
    'clearance:approve': 'clearance.waive',
    'leave-requests:read': 'leave-requests.read',
    'leave-requests:create': 'leave-requests.create',
    'leave-requests:approve': 'leave-requests.approve',
    'leave-requests:reject': 'leave-requests.reject',
    'attendance:import': 'attendance.import',
    'attendance:export': 'attendance.export',
    'attendance:manage': 'attendance.manage',
    'agent:read': 'agent.settings.read',
    'agent:configure': 'agent.settings.manage',
    'agent:manage': 'agent.settings.manage',
    'timesheets:write': 'timesheets.write',
    'timesheets:approve': 'timesheets.approve',
    'timesheets:reject': 'timesheets.reject',
    'timesheets:import': 'timesheets.import',
    'timesheets:export': 'timesheets.export',
    'payroll:write': 'payroll.write',
    'payroll:manage': 'payroll.run',
    'payroll:approve': 'payroll.review',
    'payroll:export': 'payroll.export',
    'payroll-calendars:read': 'payroll-calendars.read',
    'payroll-calendars:create': 'payroll-calendars.manage',
    'payroll-calendars:write': 'payroll-calendars.manage',
    'payroll-calendars:manage': 'payroll-calendars.manage',
    'payroll-periods:read': 'payroll-periods.read',
    'payroll-periods:create': 'payroll-periods.manage',
    'payroll-periods:write': 'payroll-periods.manage',
    'payroll-periods:manage': 'payroll-periods.manage',
    'payroll-runs:read': 'payroll-runs.read',
    'payroll-runs:create': 'payroll-runs.create',
    'payroll-runs:manage': 'payroll-runs.calculate',
    'payroll-runs:delete': 'payroll-runs.delete',
    'payroll-runs:configure': 'payroll-runs.lock',
    'payslips:read': 'payslips.read-all',
    'payslips:create': 'payslips.manage',
    'payslips:manage': 'payslips.manage',
    'payslips:approve': 'payslips.publish',
    'payslips:delete': 'payslips.void',
    'claim-types:read': 'claim-types.read',
    'claim-types:create': 'claim-types.manage',
    'claim-types:write': 'claim-types.manage',
    'claim-types:delete': 'claim-types.manage',
    'claim-types:manage': 'claim-types.manage',
    'claims:read': 'claims.read-all',
    'claims:create': 'claims.create',
    'claims:write': 'claims.update',
    'claims:approve': 'claims.manager-approve',
    'claims:reject': 'claims.reject',
    'claims:manage': 'claims.payroll-approve',
    'benefits:read': 'benefits.read',
    'benefits:create': 'benefits.assign',
    'benefits:write': 'benefits.assign',
    'benefits:approve': 'benefits.consume',
    'benefits:manage': 'benefits.manage',
    'loans:read': 'loans.read-all',
    'loans:create': 'loans.create',
    'loans:write': 'loans.update',
    'loans:approve': 'loans.approve',
    'loans:reject': 'loans.reject',
    'loans:manage': 'loans.settle',
    'employee-bank-accounts:read': 'employee-bank-accounts.read',
    'employee-bank-accounts:create': 'employee-bank-accounts.manage',
    'employee-bank-accounts:write': 'employee-bank-accounts.manage',
    'employee-bank-accounts:approve': 'employee-bank-accounts.verify',
    'business-trips:read': 'business-trips.read-all',
    'business-trips:create': 'business-trips.create',
    'business-trips:write': 'business-trips.update',
    'business-trips:approve': 'business-trips.approve',
    'business-trips:reject': 'business-trips.reject',
    'business-trips:delete': 'business-trips.cancel',
    'business-trips:manage': 'business-trips.update',
    'tada-policies:read': 'tada-policies.read',
    'tada-policies:create': 'tada-policies.manage',
    'tada-policies:write': 'tada-policies.manage',
    'tada-policies:delete': 'tada-policies.manage',
    'tada-policies:manage': 'tada-policies.manage',
    'time-payroll-policies:read': 'time-payroll-policies.read',
    'time-payroll-policies:create': 'time-payroll-policies.manage',
    'time-payroll-policies:write': 'time-payroll-policies.manage',
    'time-payroll-policies:delete': 'time-payroll-policies.manage',
    'time-payroll-policies:manage': 'time-payroll-policies.manage',
    'overtime-policies:read': 'overtime-policies.read',
    'overtime-policies:create': 'overtime-policies.manage',
    'overtime-policies:write': 'overtime-policies.manage',
    'overtime-policies:delete': 'overtime-policies.manage',
    'overtime-policies:manage': 'overtime-policies.manage',
    'payroll-time-inputs:read': 'payroll-time-inputs.read',
    'payroll-time-inputs:create': 'payroll-time-inputs.prepare',
    'payroll-time-inputs:manage': 'payroll-time-inputs.prepare',
    'tax-rules:read': 'tax-rules.read',
    'tax-rules:create': 'tax-rules.manage',
    'tax-rules:write': 'tax-rules.manage',
    'tax-rules:delete': 'tax-rules.manage',
    'tax-rules:manage': 'tax-rules.manage',
    'employee-tax-profiles:read': 'employee-tax-profiles.read',
    'employee-tax-profiles:create': 'employee-tax-profiles.manage',
    'employee-tax-profiles:write': 'employee-tax-profiles.manage',
    'employee-tax-profiles:delete': 'employee-tax-profiles.manage',
    'employee-tax-profiles:manage': 'employee-tax-profiles.manage',
    'payroll-gl:read': 'payroll-gl.read',
    'payroll-gl:create': 'payroll-gl.manage',
    'payroll-gl:write': 'payroll-gl.manage',
    'payroll-gl:delete': 'payroll-gl.manage',
    'payroll-gl:manage': 'payroll-gl.manage',
    'payroll-journal:read': 'payroll-journal.read',
    'payroll-journal:create': 'payroll-journal.generate',
    'payroll-journal:write': 'payroll-journal.generate',
    'payroll-journal:export': 'payroll-journal.export',
    'payroll-journal:manage': 'payroll-journal.manage',
    'pay-components:create': 'pay-components.manage',
    'pay-components:write': 'pay-components.manage',
    'pay-components:delete': 'pay-components.manage',
    'pay-components:manage': 'pay-components.manage',
    'compensation:create': 'compensation.manage',
    'compensation:write': 'compensation.manage',
    'compensation:delete': 'compensation.manage',
    'compensation:manage': 'compensation.manage',
    'employees:read': 'employees.read',
    'employees:create': 'employees.create',
    'employees:write': 'employees.update',
    'employees:delete': 'employees.terminate',
    'employees:export': 'employees.export',
    'employee-levels:create': 'employee-levels.manage',
    'employee-levels:write': 'employee-levels.manage',
    'employee-levels:delete': 'employee-levels.manage',
    'employee-levels:manage': 'employee-levels.manage',
    'policies:create': 'policies.manage',
    'policies:write': 'policies.manage',
    'policies:delete': 'policies.manage',
    'policies:manage': 'policies.manage',
    'documents:create': 'documents.upload',
    'documents:write': 'documents.update',
    'projects:assign': 'projects.assign',
    'project-lifecycle:write': 'project-lifecycle.update',
    'settings:configure': 'settings.update',
    'customization:configure': 'customization.publish',
    'customization:customize': 'customization.publish',
    'customization:manage': 'customization.publish',
    'users:read': 'users.read',
    'users:create': 'users.create',
    'users:write': 'users.update',
    'users:delete': 'users.delete',
    'users:assign': 'users.assign-roles',
    'users:manage': 'users.assign-roles',
    'roles:read': 'roles.read',
    'roles:create': 'roles.create',
    'roles:write': 'roles.update',
    'roles:delete': 'roles.update',
    'roles:assign': 'roles.assign-permissions',
    'roles:configure': 'roles.assign-permissions',
    'roles:manage': 'roles.assign-permissions',
    'teams:read': 'teams.read',
    'teams:create': 'teams.create',
    'teams:write': 'teams.update',
    'teams:delete': 'teams.delete',
    'teams:assign': 'teams.members.manage',
    'teams:manage': 'teams.members.manage',
    'module-views:read': 'customization.views.read',
    'module-views:create': 'customization.views.create',
    'module-views:write': 'customization.views.update',
    'module-views:delete': 'customization.views.delete',
    'module-views:customize': 'customization.views.update',
    'branding:read': 'settings.read',
    'branding:write': 'branding.manage',
    'branding:configure': 'branding.manage',
    'tenant-administration:read': 'settings.read',
    'tenant-administration:write': 'settings.update',
    'tenant-administration:configure': 'tenant.settings.manage',
    'tenant-administration:manage': 'tenant.settings.manage',
    'reports:read': 'employees.read',
    'reports:export': 'reports.export',
    'jobs:read': 'recruitment.read',
    'jobs:create': 'recruitment.create',
    'jobs:write': 'recruitment.update',
    'candidates:read': 'recruitment.read',
    'candidates:create': 'recruitment.create',
    'candidates:write': 'recruitment.update',
  };

  return (
    explicit[`${entityKey}:${normalizedPrivilege}`] ??
    `${entityKey}.${normalizedPrivilege}`
  );
}

/**
 * ITEM-0254 (ADR-0034): action-level backfill of the project-lifecycle privileges.
 * A custom role that held projects.create (with an explicit projects:CREATE row
 * above NONE) could create a template; one that held projects.update (with an
 * explicit projects:WRITE row above NONE) could edit one, apply one and close a
 * project. Each source maps to exactly one target, at the matching row's level, so
 * introducing the narrower privileges neither revokes nor widens anything.
 */
export const PROJECT_LIFECYCLE_BACKFILL_MAP = [
  {
    legacyKey: 'projects.create',
    projectsPrivilege: SecurityPrivilege.CREATE,
    lifecyclePrivilege: SecurityPrivilege.CREATE,
    lifecyclePermissionKey: 'project-lifecycle.create',
  },
  {
    legacyKey: 'projects.update',
    projectsPrivilege: SecurityPrivilege.WRITE,
    lifecyclePrivilege: SecurityPrivilege.WRITE,
    lifecyclePermissionKey: 'project-lifecycle.update',
  },
] as const;

export type MatrixPrivilegeRequirement = {
  entityKey: string;
  privilege: SecurityPrivilege;
};

/** Derive missing matrix rows for a legacy-granted custom role. */
export function legacyPermissionToMatrixPrivileges(
  permissionKey: string,
): MatrixPrivilegeRequirement[] {
  const aliases: Record<string, MatrixPrivilegeRequirement[]> = {
    'attendance.checkin': [
      {
        entityKey: ENTITY_KEYS.ATTENDANCE,
        privilege: SecurityPrivilege.CREATE,
      },
    ],
    'attendance.checkout': [
      {
        entityKey: ENTITY_KEYS.ATTENDANCE,
        privilege: SecurityPrivilege.CREATE,
      },
    ],
    'attendance.override': [
      {
        entityKey: ENTITY_KEYS.ATTENDANCE,
        privilege: SecurityPrivilege.MANAGE,
      },
    ],
    'documents.upload': [
      { entityKey: ENTITY_KEYS.DOCUMENTS, privilege: SecurityPrivilege.CREATE },
    ],
    'documents.update': [
      { entityKey: ENTITY_KEYS.DOCUMENTS, privilege: SecurityPrivilege.WRITE },
    ],
    'documents.delete': [
      { entityKey: ENTITY_KEYS.DOCUMENTS, privilege: SecurityPrivilege.DELETE },
    ],
    'documents.types.manage': [
      {
        entityKey: ENTITY_KEYS.DOCUMENTS,
        privilege: SecurityPrivilege.CONFIGURE,
      },
    ],
    'documents.categories.manage': [
      {
        entityKey: ENTITY_KEYS.DOCUMENTS,
        privilege: SecurityPrivilege.CONFIGURE,
      },
    ],
    'billing.view': [
      {
        entityKey: ENTITY_KEYS.TENANT_ADMINISTRATION,
        privilege: SecurityPrivilege.READ,
      },
    ],
    'billing.manage': [
      {
        entityKey: ENTITY_KEYS.TENANT_ADMINISTRATION,
        privilege: SecurityPrivilege.MANAGE,
      },
    ],
    'organization.manage': [
      { entityKey: ENTITY_KEYS.HIERARCHY, privilege: SecurityPrivilege.MANAGE },
    ],
    'business-units.read': [
      { entityKey: ENTITY_KEYS.HIERARCHY, privilege: SecurityPrivilege.READ },
    ],
    'departments.read': [
      { entityKey: ENTITY_KEYS.HIERARCHY, privilege: SecurityPrivilege.READ },
    ],
    'departments.create': [
      { entityKey: ENTITY_KEYS.HIERARCHY, privilege: SecurityPrivilege.MANAGE },
    ],
    'departments.update': [
      { entityKey: ENTITY_KEYS.HIERARCHY, privilege: SecurityPrivilege.MANAGE },
    ],
    'designations.read': [
      { entityKey: ENTITY_KEYS.HIERARCHY, privilege: SecurityPrivilege.READ },
    ],
    'designations.create': [
      { entityKey: ENTITY_KEYS.HIERARCHY, privilege: SecurityPrivilege.MANAGE },
    ],
    'designations.update': [
      { entityKey: ENTITY_KEYS.HIERARCHY, privilege: SecurityPrivilege.MANAGE },
    ],
    'locations.read': [
      { entityKey: ENTITY_KEYS.HIERARCHY, privilege: SecurityPrivilege.READ },
    ],
    'locations.create': [
      { entityKey: ENTITY_KEYS.HIERARCHY, privilege: SecurityPrivilege.MANAGE },
    ],
    'locations.update': [
      { entityKey: ENTITY_KEYS.HIERARCHY, privilege: SecurityPrivilege.MANAGE },
    ],
    'timesheets.read.team': [
      { entityKey: ENTITY_KEYS.TIMESHEETS, privilege: SecurityPrivilege.READ },
    ],
    'timesheets.settings.read': [
      { entityKey: ENTITY_KEYS.TIMESHEETS, privilege: SecurityPrivilege.READ },
    ],
    'timesheets.policy.resolution.read': [
      { entityKey: ENTITY_KEYS.TIMESHEETS, privilege: SecurityPrivilege.READ },
    ],
    'timesheets.submit': [
      { entityKey: ENTITY_KEYS.TIMESHEETS, privilege: SecurityPrivilege.WRITE },
    ],
    'timesheets.withdraw': [
      { entityKey: ENTITY_KEYS.TIMESHEETS, privilege: SecurityPrivilege.WRITE },
    ],
    'timesheets.reopen': [
      { entityKey: ENTITY_KEYS.TIMESHEETS, privilege: SecurityPrivilege.WRITE },
    ],
    'timesheets.override': [
      {
        entityKey: ENTITY_KEYS.TIMESHEETS,
        privilege: SecurityPrivilege.MANAGE,
      },
    ],
    'timesheets.payroll.handoff': [
      {
        entityKey: ENTITY_KEYS.TIMESHEETS,
        privilege: SecurityPrivilege.MANAGE,
      },
    ],
    'timesheets.jobs.run': [
      {
        entityKey: ENTITY_KEYS.TIMESHEETS,
        privilege: SecurityPrivilege.MANAGE,
      },
    ],
    'timesheets.template.export': [
      {
        entityKey: ENTITY_KEYS.TIMESHEETS,
        privilege: SecurityPrivilege.EXPORT,
      },
    ],
    'timesheets.policy.configure': [
      {
        entityKey: ENTITY_KEYS.TIMESHEETS,
        privilege: SecurityPrivilege.CONFIGURE,
      },
    ],
    'payroll.settings.read': [
      { entityKey: ENTITY_KEYS.SETTINGS, privilege: SecurityPrivilege.READ },
      { entityKey: ENTITY_KEYS.PAYROLL, privilege: SecurityPrivilege.READ },
    ],
    'payroll.settings.update': [
      { entityKey: ENTITY_KEYS.PAYROLL, privilege: SecurityPrivilege.WRITE },
    ],
    'payroll.finalize': [
      { entityKey: ENTITY_KEYS.PAYROLL, privilege: SecurityPrivilege.MANAGE },
    ],
    'payroll-tax.calculate': [
      { entityKey: ENTITY_KEYS.PAYROLL, privilege: SecurityPrivilege.MANAGE },
    ],
    'payroll-operations.dashboard': [
      {
        entityKey: ENTITY_KEYS.PAYROLL_RUNS,
        privilege: SecurityPrivilege.READ,
      },
    ],
    'payroll-exceptions.read': [
      {
        entityKey: ENTITY_KEYS.PAYROLL_RUNS,
        privilege: SecurityPrivilege.READ,
      },
    ],
    'payroll-exceptions.export': [
      { entityKey: ENTITY_KEYS.PAYROLL, privilege: SecurityPrivilege.EXPORT },
    ],
    'payroll-bank-export.generate': [
      { entityKey: ENTITY_KEYS.PAYROLL, privilege: SecurityPrivilege.EXPORT },
    ],
    'payroll-runs.manage': [
      {
        entityKey: ENTITY_KEYS.PAYROLL_RUNS,
        privilege: SecurityPrivilege.MANAGE,
      },
    ],
    'payroll-runs.finalize': [
      {
        entityKey: ENTITY_KEYS.PAYROLL_RUNS,
        privilege: SecurityPrivilege.MANAGE,
      },
    ],
    'payroll-runs.disburse': [
      {
        entityKey: ENTITY_KEYS.PAYROLL_RUNS,
        privilege: SecurityPrivilege.MANAGE,
      },
    ],
    'claims.read-own': [
      { entityKey: ENTITY_KEYS.CLAIMS, privilege: SecurityPrivilege.READ },
    ],
    'claims.cancel': [
      { entityKey: ENTITY_KEYS.CLAIMS, privilege: SecurityPrivilege.WRITE },
    ],
    'benefits.read-own': [
      { entityKey: ENTITY_KEYS.BENEFITS, privilege: SecurityPrivilege.READ },
    ],
    'approvals.readAssigned': [
      { entityKey: ENTITY_KEYS.BENEFITS, privilege: SecurityPrivilege.APPROVE },
    ],
    'loans.read-own': [
      { entityKey: ENTITY_KEYS.LOANS, privilege: SecurityPrivilege.READ },
    ],
    'banks.read': [
      {
        entityKey: ENTITY_KEYS.EMPLOYEE_BANK_ACCOUNTS,
        privilege: SecurityPrivilege.READ,
      },
    ],
    'banks.manage': [
      {
        entityKey: ENTITY_KEYS.EMPLOYEE_BANK_ACCOUNTS,
        privilege: SecurityPrivilege.MANAGE,
      },
    ],
    'employee-bank-accounts.read-own': [
      {
        entityKey: ENTITY_KEYS.EMPLOYEE_BANK_ACCOUNTS,
        privilege: SecurityPrivilege.READ,
      },
    ],
    'business-trips.read-own': [
      {
        entityKey: ENTITY_KEYS.BUSINESS_TRIPS,
        privilege: SecurityPrivilege.READ,
      },
    ],
    'payslips.read-own': [
      { entityKey: ENTITY_KEYS.PAYSLIPS, privilege: SecurityPrivilege.READ },
    ],
    'payslips.download': [
      { entityKey: ENTITY_KEYS.PAYSLIPS, privilege: SecurityPrivilege.READ },
    ],
    'payslips.deliver': [
      { entityKey: ENTITY_KEYS.PAYSLIPS, privilege: SecurityPrivilege.MANAGE },
    ],
  };
  const requirements = [...(aliases[permissionKey] ?? [])];
  const bridgeAliases: Array<
    [permissionKeys: string[], entityKey: string, privilege: SecurityPrivilege]
  > = [
    [
      ['dashboard.view', 'inbox.read', 'notifications.read'],
      ENTITY_KEYS.USER_PREFERENCES,
      SecurityPrivilege.READ,
    ],
    [
      ['inbox.markRead', 'inbox.dismiss', 'inbox.archive'],
      ENTITY_KEYS.USER_PREFERENCES,
      SecurityPrivilege.WRITE,
    ],
    [
      ['tenant.update'],
      ENTITY_KEYS.TENANT_ADMINISTRATION,
      SecurityPrivilege.MANAGE,
    ],
    [['permissions.read'], ENTITY_KEYS.ROLES, SecurityPrivilege.READ],
    [['appDownloads.read'], ENTITY_KEYS.AGENT, SecurityPrivilege.READ],
    [['appDownloads.manage'], ENTITY_KEYS.AGENT, SecurityPrivilege.MANAGE],
    // Reviewing captured DLP content is an agent-domain read; the sensitive gate
    // is the legacy `dlp.review` key, held by no role by default (TASK-0020).
    [['dlp.review'], ENTITY_KEYS.AGENT, SecurityPrivilege.READ],
    [
      ['approval-matrices.read', 'sla.read', 'workflows.read'],
      ENTITY_KEYS.SETTINGS,
      SecurityPrivilege.READ,
    ],
    [
      ['approval-matrices.create'],
      ENTITY_KEYS.SETTINGS,
      SecurityPrivilege.CREATE,
    ],
    [
      ['approval-matrices.update'],
      ENTITY_KEYS.SETTINGS,
      SecurityPrivilege.WRITE,
    ],
    [
      ['approval-matrices.delete'],
      ENTITY_KEYS.SETTINGS,
      SecurityPrivilege.DELETE,
    ],
    [['workflows.manage'], ENTITY_KEYS.SETTINGS, SecurityPrivilege.MANAGE],
    [
      ['notification.templates.read', 'notification.providers.read'],
      ENTITY_KEYS.SETTINGS,
      SecurityPrivilege.READ,
    ],
    [
      ['notification.templates.manage', 'notification.providers.manage'],
      ENTITY_KEYS.SETTINGS,
      SecurityPrivilege.CONFIGURE,
    ],
    [
      ['notification.logs.read', 'notification.diagnostics.read', 'audit.read'],
      ENTITY_KEYS.REPORTS,
      SecurityPrivilege.READ,
    ],
    [
      ['data-management.view', 'data-management.template.download'],
      ENTITY_KEYS.CUSTOM_RECORDS,
      SecurityPrivilege.READ,
    ],
    [
      ['data-management.import.validate', 'data-management.import.execute'],
      ENTITY_KEYS.CUSTOM_RECORDS,
      SecurityPrivilege.IMPORT,
    ],
    [
      ['data-management.export'],
      ENTITY_KEYS.CUSTOM_RECORDS,
      SecurityPrivilege.EXPORT,
    ],
    [
      ['data-management.import.cancel'],
      ENTITY_KEYS.CUSTOM_RECORDS,
      SecurityPrivilege.MANAGE,
    ],
    [
      [
        'attendance.read',
        'attendanceDevices.read',
        'attendanceMappings.read',
        'attendanceProvisioning.read',
        'gateways.read',
        'integrations.read',
      ],
      ENTITY_KEYS.ATTENDANCE,
      SecurityPrivilege.READ,
    ],
    [
      [
        'attendance.integration.manage',
        'attendanceDevices.manage',
        'attendanceMappings.manage',
        'attendanceProvisioning.manage',
        'gateways.manage',
        'integrations.manage',
      ],
      ENTITY_KEYS.ATTENDANCE,
      SecurityPrivilege.MANAGE,
    ],
    [
      [
        'attendance.correction.read',
        'attendance.correction.readOwn',
        'attendance.correction.readTeam',
      ],
      ENTITY_KEYS.ATTENDANCE,
      SecurityPrivilege.READ,
    ],
    [
      ['attendance.correction.create'],
      ENTITY_KEYS.ATTENDANCE,
      SecurityPrivilege.CREATE,
    ],
    [
      ['attendance.correction.approve'],
      ENTITY_KEYS.ATTENDANCE,
      SecurityPrivilege.APPROVE,
    ],
    [
      ['attendance.correction.reject'],
      ENTITY_KEYS.ATTENDANCE,
      SecurityPrivilege.REJECT,
    ],
    [
      ['attendance.correction.cancel'],
      ENTITY_KEYS.ATTENDANCE,
      SecurityPrivilege.DELETE,
    ],
    [
      ['attendance.correction.manage'],
      ENTITY_KEYS.ATTENDANCE,
      SecurityPrivilege.MANAGE,
    ],
    [
      ['customers.read', 'timeline.read'],
      ENTITY_KEYS.PROJECTS,
      SecurityPrivilege.READ,
    ],
    [['customers.create'], ENTITY_KEYS.PROJECTS, SecurityPrivilege.CREATE],
    [['customers.write'], ENTITY_KEYS.PROJECTS, SecurityPrivilege.WRITE],
    // BUG-2007 - customers can now be deleted; tenant-scoped and refused when
    // dependent projects exist, same as the projects delete route below.
    [['customers.delete'], ENTITY_KEYS.PROJECTS, SecurityPrivilege.DELETE],
    [
      ['customization.modules.manage'],
      ENTITY_KEYS.CUSTOMIZATION,
      SecurityPrivilege.MANAGE,
    ],
    [
      ['employee-levels.read'],
      ENTITY_KEYS.EMPLOYEE_LEVELS,
      SecurityPrivilege.READ,
    ],
    [
      [
        'employees.read.self',
        'employees.documents.read.self',
        'employees.history.read.self',
        'employees.education.read.self',
      ],
      ENTITY_KEYS.EMPLOYEES,
      SecurityPrivilege.READ,
    ],
    [
      [
        'employees.update.self',
        'employees.documents.upload.self',
        'employees.documents.delete.self',
        'employees.education.create.self',
        'employees.education.update.self',
        'employees.education.delete.self',
        'employees.history.create',
      ],
      ENTITY_KEYS.EMPLOYEES,
      SecurityPrivilege.WRITE,
    ],
    [['employment-types.read'], ENTITY_KEYS.EMPLOYEES, SecurityPrivilege.READ],
    [
      ['employment-types.manage'],
      ENTITY_KEYS.EMPLOYEES,
      SecurityPrivilege.MANAGE,
    ],
    [['work-profiles.read'], ENTITY_KEYS.EMPLOYEES, SecurityPrivilege.READ],
    [['work-profiles.manage'], ENTITY_KEYS.EMPLOYEES, SecurityPrivilege.MANAGE],
    [['work-items.read'], ENTITY_KEYS.EMPLOYEES, SecurityPrivilege.READ],
    [['work-items.write'], ENTITY_KEYS.EMPLOYEES, SecurityPrivilege.WRITE],
    [['work-queues.read'], ENTITY_KEYS.EMPLOYEES, SecurityPrivilege.READ],
    [['work-queues.manage'], ENTITY_KEYS.EMPLOYEES, SecurityPrivilege.MANAGE],
    [['contributions.read'], ENTITY_KEYS.EMPLOYEES, SecurityPrivilege.READ],
    [['contributions.write'], ENTITY_KEYS.EMPLOYEES, SecurityPrivilege.WRITE],
    [['contributions.verify'], ENTITY_KEYS.EMPLOYEES, SecurityPrivilege.READ],
    [['daily-updates.read'], ENTITY_KEYS.EMPLOYEES, SecurityPrivilege.READ],
    [['daily-updates.write'], ENTITY_KEYS.EMPLOYEES, SecurityPrivilege.WRITE],
    [
      ['daily-updates.acknowledge'],
      ENTITY_KEYS.EMPLOYEES,
      SecurityPrivilege.READ,
    ],
    [['daily-updates.manage'], ENTITY_KEYS.EMPLOYEES, SecurityPrivilege.MANAGE],
    [['roster.read'], ENTITY_KEYS.EMPLOYEES, SecurityPrivilege.READ],
    [['roster.manage'], ENTITY_KEYS.EMPLOYEES, SecurityPrivilege.WRITE],
    [['roster.exception'], ENTITY_KEYS.EMPLOYEES, SecurityPrivilege.MANAGE],
    [
      [
        'leave-types.read',
        'leave-policies.read',
        'leave-policy-assignments.read',
      ],
      ENTITY_KEYS.LEAVE_REQUESTS,
      SecurityPrivilege.READ,
    ],
    [
      [
        'leave-types.create',
        'leave-policies.create',
        'leave-policy-assignments.create',
      ],
      ENTITY_KEYS.LEAVE_REQUESTS,
      SecurityPrivilege.CREATE,
    ],
    [
      [
        'leave-types.update',
        'leave-policies.update',
        'leave-policy-assignments.update',
      ],
      ENTITY_KEYS.LEAVE_REQUESTS,
      SecurityPrivilege.WRITE,
    ],
    [
      ['leave-policy-assignments.delete', 'leave-requests.cancel'],
      ENTITY_KEYS.LEAVE_REQUESTS,
      SecurityPrivilege.DELETE,
    ],
    [['locations.read'], ENTITY_KEYS.HIERARCHY, SecurityPrivilege.READ],
    [['onboarding.read'], ENTITY_KEYS.ONBOARDING, SecurityPrivilege.READ],
    [['onboarding.create'], ENTITY_KEYS.ONBOARDING, SecurityPrivilege.CREATE],
    [['onboarding.update'], ENTITY_KEYS.ONBOARDING, SecurityPrivilege.WRITE],
    [['onboarding.delete'], ENTITY_KEYS.ONBOARDING, SecurityPrivilege.DELETE],
    [['projects.read'], ENTITY_KEYS.PROJECTS, SecurityPrivilege.READ],
    [['projects.create'], ENTITY_KEYS.PROJECTS, SecurityPrivilege.CREATE],
    [['projects.update'], ENTITY_KEYS.PROJECTS, SecurityPrivilege.WRITE],
    // BUG-2007 - real delete, tenant-scoped, refused when dependent data exists.
    [['projects.delete'], ENTITY_KEYS.PROJECTS, SecurityPrivilege.DELETE],
    [['recruitment.advance'], ENTITY_KEYS.CANDIDATES, SecurityPrivilege.WRITE],
    [['recruitment.delete'], ENTITY_KEYS.CANDIDATES, SecurityPrivilege.DELETE],
  ];

  for (const [permissionKeys, entityKey, privilege] of bridgeAliases) {
    if (permissionKeys.includes(permissionKey)) {
      requirements.push({ entityKey, privilege });
    }
  }

  for (const entity of RBAC_ENTITIES) {
    for (const privilege of RBAC_PRIVILEGES) {
      if (
        matrixPrivilegeToPermissionKey(entity.key, privilege) === permissionKey
      ) {
        requirements.push({ entityKey: entity.key, privilege });
      }
    }
  }

  return Array.from(
    new Map(
      requirements.map((item) => [`${item.entityKey}:${item.privilege}`, item]),
    ).values(),
  );
}
