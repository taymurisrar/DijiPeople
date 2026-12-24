export type ErrorSeverity = 'info' | 'warning' | 'error' | 'critical';

export type ErrorCategory =
  | 'auth'
  | 'session'
  | 'access'
  | 'rbac'
  | 'tenant'
  | 'organization'
  | 'business-unit'
  | 'user'
  | 'employee'
  | 'attendance'
  | 'project'
  | 'validation'
  | 'database'
  | 'file'
  | 'notification'
  | 'integration'
  | 'agent'
  | 'payroll'
  | 'settings'
  | 'network'
  | 'system';

export type ErrorCatalogEntry = {
  statusCode: number;
  message: string;
  description: string;
  severity: ErrorSeverity;
  category: ErrorCategory;
  userAction?: string;
  retryable: boolean;
};

export const ERROR_CATALOG = {
  AUTH_INVALID_CREDENTIALS: entry(
    401,
    'Invalid credentials',
    'The email or password you entered is not correct.',
    'warning',
    'auth',
  ),
  AUTH_PASSWORD_EXPIRED: entry(
    401,
    'Password expired',
    'Your password has expired. Reset it to sign in again.',
    'warning',
    'auth',
  ),
  AUTH_ACCOUNT_DISABLED: entry(
    403,
    'Account disabled',
    'This account has been disabled. Contact your administrator.',
    'warning',
    'auth',
  ),
  AUTH_ACCOUNT_LOCKED: entry(
    423,
    'Account locked',
    'This account is temporarily locked after too many failed attempts.',
    'warning',
    'auth',
  ),
  AUTH_TOKEN_MISSING: entry(
    401,
    'Authentication required',
    'Access token is required to continue.',
    'warning',
    'auth',
    'Sign in again.',
  ),
  AUTH_TOKEN_INVALID: entry(
    401,
    'Session expired',
    'Your session has expired. Please sign in again.',
    'warning',
    'auth',
    'Sign in again.',
  ),
  AUTH_REFRESH_TOKEN_INVALID: entry(
    401,
    'Session expired',
    'Your session has expired. Please sign in again.',
    'warning',
    'auth',
    'Sign in again.',
  ),
  AUTH_UNAUTHORIZED: entry(
    401,
    'Authentication required',
    'You must be signed in to perform this action.',
    'warning',
    'auth',
    'Sign in again.',
  ),
  SESSION_EXPIRED: entry(
    401,
    'Session expired',
    'Your session has expired. Please sign in again.',
    'warning',
    'session',
    'Sign in again.',
  ),
  SESSION_REVOKED: entry(
    401,
    'Session ended',
    'This session is no longer active. Please sign in again.',
    'warning',
    'session',
    'Sign in again.',
  ),
  SESSION_CONFLICT: entry(
    409,
    'Session conflict',
    'This session conflicts with another active session.',
    'warning',
    'session',
  ),
  SESSION_INVALID_CONTEXT: entry(
    401,
    'Invalid session context',
    'The current session context could not be verified.',
    'warning',
    'session',
  ),
  ACCESS_DENIED: entry(
    403,
    'Access denied',
    'You do not have permission to perform this action.',
    'warning',
    'access',
  ),
  // BUG-3155 — a write, filter or sort named a field the caller may not read in
  // clear (or may not change). Refused rather than silently dropped, so a real
  // change is never reported as saved.
  FIELD_ACCESS_FORBIDDEN: entry(
    403,
    'Field access denied',
    'You do not have permission to use or change one or more of these fields.',
    'warning',
    'access',
  ),
  RBAC_PERMISSION_MISSING: entry(
    403,
    'Permission missing',
    'Your role does not include the permission required for this action.',
    'warning',
    'rbac',
  ),
  RBAC_ROLE_MISSING: entry(
    403,
    'Role missing',
    'Your account does not include the role required for this action.',
    'warning',
    'rbac',
  ),
  RBAC_SCOPE_VIOLATION: entry(
    403,
    'Scope violation',
    'This record is outside your permitted access scope.',
    'warning',
    'rbac',
  ),
  PERMISSION_ASSIGNMENT_FAILED: entry(
    400,
    'Permission assignment failed',
    'The permission assignment could not be saved.',
    'error',
    'rbac',
  ),
  TENANT_CONTEXT_MISSING: entry(
    400,
    'Tenant context missing',
    'The request did not include a valid tenant context.',
    'warning',
    'tenant',
  ),
  TENANT_NOT_FOUND: entry(
    404,
    'Tenant not found',
    'The requested tenant could not be found.',
    'warning',
    'tenant',
  ),
  TENANT_INACTIVE: entry(
    403,
    'Tenant inactive',
    'This tenant is not active.',
    'warning',
    'tenant',
  ),
  TENANT_SLUG_INVALID: entry(
    400,
    'Invalid tenant slug',
    'The tenant slug format is not valid.',
    'warning',
    'tenant',
  ),
  TENANT_SLUG_ALREADY_EXISTS: entry(
    409,
    'Tenant slug already exists',
    'Another tenant is already using this slug.',
    'warning',
    'tenant',
  ),
  TENANT_ACCESS_DENIED: entry(
    403,
    'Tenant access denied',
    'You do not have access to this tenant.',
    'warning',
    'tenant',
  ),
  /*
   * BUG-3334 — one code for "this price cannot be bought", whatever the reason:
   * unknown id, inactive, DRAFT, unscoped, or scoped to a market other than the
   * caller's. Deliberately one message for all of them, matching the existing
   * `NotFoundException('Plan price not found.')` this replaces: a distinct
   * message per reason would tell a caller which precondition failed, and on
   * the anonymous write paths that is an enumeration oracle over a value they
   * supplied.
   */
  BILLING_PLAN_PRICE_UNAVAILABLE: entry(
    404,
    'Plan price not found',
    'This plan price is not available for purchase.',
    'warning',
    'tenant',
  ),
  /*
   * Distinct from ACCESS_DENIED on purpose (BUG-1952). A commercial boundary and
   * an authorization boundary produce the same 403 status, and a client that
   * cannot tell them apart shows "you do not have permission" to a tenant
   * administrator who holds every permission there is — which reads as a
   * permissions bug and gets reported as one. The code carries the difference,
   * and each frontend maps it to its own copy.
   */
  TENANT_FEATURE_NOT_ENTITLED: entry(
    403,
    'Not included in your plan',
    'This module is not part of your current subscription plan.',
    'warning',
    'tenant',
    'Ask your administrator to upgrade the subscription plan to use it.',
  ),
  /*
   * 503 and retryable, not 403. When the platform cannot resolve what a tenant
   * bought, the honest statement is "we could not check", not "you did not buy
   * this" — and only one of those is something a customer can act on. The
   * resolver reaches this only on a cold cache; a tenant that resolved a moment
   * ago keeps its last answer instead of being refused.
   */
  TENANT_ENTITLEMENT_UNAVAILABLE: entry(
    503,
    'Plan check unavailable',
    'Your subscription entitlements could not be verified just now.',
    'error',
    'tenant',
    'Try again in a moment.',
    true,
  ),
  ORGANIZATION_NOT_FOUND: entry(
    404,
    'Organization not found',
    'The requested organization could not be found.',
    'warning',
    'organization',
  ),
  ORGANIZATION_ACCESS_DENIED: entry(
    403,
    'Organization access denied',
    'You do not have access to this organization.',
    'warning',
    'organization',
  ),
  BUSINESS_UNIT_NOT_FOUND: entry(
    404,
    'Business unit not found',
    'The requested business unit could not be found.',
    'warning',
    'business-unit',
  ),
  BUSINESS_UNIT_ACCESS_DENIED: entry(
    403,
    'Business unit access denied',
    'You do not have access to this business unit.',
    'warning',
    'business-unit',
  ),
  BUSINESS_UNIT_SCOPE_VIOLATION: entry(
    403,
    'Business unit scope violation',
    'This record is outside your permitted business unit scope.',
    'warning',
    'business-unit',
  ),
  USER_NOT_FOUND: entry(
    404,
    'User not found',
    'The requested user could not be found.',
    'warning',
    'user',
  ),
  USER_ALREADY_EXISTS: entry(
    409,
    'User already exists',
    'A user with these details already exists.',
    'warning',
    'user',
  ),
  USER_INVITATION_INVALID: entry(
    400,
    'Invalid invitation',
    'This user invitation is invalid or can no longer be used.',
    'warning',
    'user',
  ),
  USER_ACTIVATION_EXPIRED: entry(
    410,
    'Activation expired',
    'The account activation link has expired.',
    'warning',
    'user',
  ),
  EMPLOYEE_NOT_FOUND: entry(
    404,
    'Employee not found',
    'The requested employee record could not be found.',
    'warning',
    'employee',
  ),
  EMPLOYEE_ACCESS_DENIED: entry(
    403,
    'Access denied',
    'You do not have permission to view this employee record.',
    'warning',
    'employee',
  ),
  EMPLOYEE_DUPLICATE_CODE: entry(
    409,
    'Duplicate employee code',
    'Another employee already uses this employee code.',
    'warning',
    'employee',
  ),
  EMPLOYEE_CREATE_FAILED: entry(
    400,
    'Employee create failed',
    'The employee record could not be created.',
    'error',
    'employee',
  ),
  EMPLOYEE_UPDATE_FAILED: entry(
    400,
    'Employee update failed',
    'The employee record could not be updated.',
    'error',
    'employee',
  ),
  EMPLOYEE_DELETE_FAILED: entry(
    400,
    'Employee delete failed',
    'The employee record could not be deleted.',
    'error',
    'employee',
  ),
  /*
   * BUG-2007 - projects and customers could be created but never deleted.
   * The product decision was to add real delete rather than keep
   * retire-by-status, refusing with a reasoned error instead of cascading
   * away assignments, timesheet entries or cost allocations silently.
   */
  PROJECT_DELETE_HAS_DEPENDENTS: entry(
    409,
    'Project has dependent data',
    'This project has assignments, timesheet entries or cost allocations tied to it and cannot be deleted. Remove or reassign those first, or cancel the project instead.',
    'warning',
    'project',
    'Remove the assignments and other records linked to this project, or set its status to Cancelled instead of deleting it.',
  ),
  CUSTOMER_DELETE_HAS_DEPENDENTS: entry(
    409,
    'Customer has dependent projects',
    'This customer has projects tied to it and cannot be deleted. Remove or reassign those projects first.',
    'warning',
    'project',
    'Delete or reassign the projects linked to this customer before deleting it.',
  ),
  /*
   * WP-18.S1 - role dashboards. A role view summarises the reach it needs; asking for
   * a wider one than the caller's own is refused rather than quietly narrowed.
   */
  /* WP-18.S2 - the operations center aggregates other people's work. */
  WORK_OPERATIONS_REACH_REQUIRED: entry(
    403,
    'Operations center not available',
    'The operations center summarises the work of other people, and your reach covers only your own.',
    'warning',
    'access',
    'Open My work to see your own figures.',
  ),
  WORK_OPERATIONS_PERIOD_INVALID: entry(
    400,
    'Period not valid',
    'A timeline period must end after it starts and cover at most 93 days.',
    'warning',
    'validation',
    'Choose a shorter period that ends after it starts.',
  ),
  WORK_DASHBOARD_ROLE_FORBIDDEN: entry(
    403,
    'Dashboard not available',
    'Your reach does not allow that dashboard.',
    'warning',
    'access',
    'Open the dashboard that matches your role.',
  ),
  /*
   * WP-06.S4 - project templates and closure. A closed project accepts no new
   * work and its work is read-only until it is reopened.
   */
  PROJECT_CLOSED: entry(
    409,
    'Project is closed',
    'This project is closed. Its work cannot be added to or changed until the project is reopened.',
    'warning',
    'project',
    'Reopen the project first if the work needs to change.',
  ),
  PROJECT_CLOSE_OPEN_ITEMS: entry(
    409,
    'Project still has open work',
    'This project has work that is not finished. Reassign it to a person or cancel it as part of closing the project.',
    'warning',
    'project',
    'Choose to reassign or cancel the open work when closing the project.',
  ),
  PROJECT_STATUS_VIA_CLOSURE: entry(
    409,
    'Use project closure',
    'A project is closed and reopened through its closure review, not by changing its status.',
    'warning',
    'project',
    'Use Close project or Reopen project on the project.',
  ),
  PROJECT_CLOSURE_STATE: entry(
    409,
    'Project closure is not in that state',
    'The project closure cannot make that move from its current state.',
    'warning',
    'project',
    'Reload the project and check its closure state.',
  ),
  PROJECT_TEMPLATE_INVALID: entry(
    400,
    'Project template is not valid',
    'The template definition has problems and cannot be saved or applied.',
    'warning',
    'project',
    'Fix the listed problems in the template and try again.',
  ),
  PROJECT_TEMPLATE_APPLIED: entry(
    409,
    'Template already applied',
    'This template was already applied to the project with the same run key.',
    'warning',
    'project',
    'Nothing more to do: the work from this run already exists.',
  ),
  /*
   * ITEM-0254 (ADR-0034) - project-lifecycle.manage is project-scoped for a role
   * that does not hold it tenant-wide.
   */
  PROJECT_LIFECYCLE_OUT_OF_SCOPE: entry(
    403,
    'Not your project to manage',
    'Your role may manage templates and closure only for projects you manage, and for templates you created.',
    'warning',
    'project',
    'Ask the project manager or an administrator to make this change.',
  ),
  VALIDATION_FAILED: entry(
    400,
    'Validation failed',
    'Review the highlighted fields and submit again.',
    'warning',
    'validation',
  ),
  VALIDATION_REQUIRED_FIELD: entry(
    400,
    'Required field missing',
    'A required field is missing.',
    'warning',
    'validation',
  ),
  VALIDATION_INVALID_FORMAT: entry(
    400,
    'Invalid format',
    'One or more fields use an invalid format.',
    'warning',
    'validation',
  ),
  VALIDATION_DUPLICATE_VALUE: entry(
    409,
    'Duplicate value',
    'A record with this value already exists.',
    'warning',
    'validation',
  ),
  DATABASE_OPERATION_FAILED: entry(
    500,
    'Database operation failed',
    'The database operation could not be completed.',
    'error',
    'database',
    'Try again later.',
    true,
  ),
  DATABASE_RECORD_NOT_FOUND: entry(
    404,
    'Record not found',
    'The requested record could not be found.',
    'warning',
    'database',
  ),
  DATABASE_DUPLICATE_RECORD: entry(
    409,
    'Duplicate record',
    'A record with the same unique value already exists.',
    'warning',
    'database',
  ),
  TRAINING_QUIZ_REQUIRED: entry(
    409,
    'Quiz required',
    'Pass the course quiz before submitting this training assignment.',
    'warning',
    'validation',
  ),
  QUALIFICATION_REQUIRED: entry(
    409,
    'Qualification required',
    'The worker does not hold every qualification this queue requires.',
    'warning',
    'validation',
  ),
  REQUISITION_INVALID_DATE: entry(
    400,
    'Not a real date',
    'The date or period is not a real calendar day, or ends before it starts.',
    'warning',
    'validation',
  ),
  REQUISITION_BAND_ORDER: entry(
    400,
    'Budget band out of order',
    'The budget band minimum is above its maximum.',
    'warning',
    'validation',
  ),
  REQUISITION_LINK_NOT_FOUND: entry(
    400,
    'Linked record not found',
    'The department, business unit or hiring manager does not exist for this organisation.',
    'warning',
    'validation',
  ),
  REQUISITION_EXCEPTION_NOTE: entry(
    400,
    'Say why',
    'A headcount past the budget needs a reason.',
    'warning',
    'validation',
  ),
  REQUISITION_REJECT_NOTE: entry(
    400,
    'Say why',
    'Rejecting a requisition needs a reason.',
    'warning',
    'validation',
  ),
  REQUISITION_NOT_REQUESTER: entry(
    403,
    'Not your requisition',
    'Only the person who raised a requisition can change, submit or cancel it.',
    'warning',
    'validation',
  ),
  REQUISITION_SELF_DECISION: entry(
    403,
    'Cannot decide your own request',
    'You cannot approve or reject a requisition you raised or are the hiring manager of.',
    'warning',
    'validation',
  ),
  REQUISITION_NOT_APPROVER: entry(
    403,
    'Not the approver',
    "Only the hiring manager's manager or HR can decide this.",
    'warning',
    'validation',
  ),
  REQUISITION_EXCEPTION_FORBIDDEN: entry(
    403,
    'Exception needs HR',
    'Only HR can approve a headcount past the budget.',
    'warning',
    'validation',
  ),
  REQUISITION_NOT_EDITABLE: entry(
    409,
    'Requisition cannot be edited',
    'Only a draft or a rejected requisition can be edited.',
    'warning',
    'validation',
  ),
  REQUISITION_BAD_STATE: entry(
    409,
    'Requisition is in another state',
    'The requisition is not in a state that allows this.',
    'warning',
    'validation',
  ),
  REQUISITION_BUDGET_EXCEEDED: entry(
    409,
    'Headcount budget exceeded',
    'Approving this requisition would go past the department headcount budget for the period.',
    'warning',
    'validation',
  ),
  REQUISITION_NOT_APPROVED: entry(
    409,
    'Requisition not approved',
    'Only an approved requisition can open a position.',
    'warning',
    'validation',
  ),
  REQUISITION_OPENING_EXISTS: entry(
    409,
    'Opening already created',
    'This requisition already has its job opening.',
    'warning',
    'validation',
  ),
  HEADCOUNT_BUDGET_OVERLAP: entry(
    409,
    'Budget period overlaps',
    'The department already has a headcount budget covering part of that period.',
    'warning',
    'validation',
  ),
  DEVELOPMENT_SELF_REVIEW: entry(
    403,
    'Cannot decide your own request',
    'You cannot approve, send back or decline your own plan or application.',
    'warning',
    'validation',
  ),
  DEVELOPMENT_NOT_REVIEWER: entry(
    403,
    'Not the reviewer',
    "Only the person's manager or HR can decide this.",
    'warning',
    'validation',
  ),
  DEVELOPMENT_NOT_YOURS: entry(
    403,
    'Not your plan',
    'You can change only your own development plan.',
    'warning',
    'validation',
  ),
  DEVELOPMENT_PLAN_STATE: entry(
    409,
    'Plan is in another state',
    'The plan is not in a state that allows this.',
    'warning',
    'validation',
  ),
  DEVELOPMENT_APPLICATION_STATE: entry(
    409,
    'Application is in another state',
    'The application is not in a state that allows this.',
    'warning',
    'validation',
  ),
  DEVELOPMENT_OPPORTUNITY_STATE: entry(
    409,
    'Opportunity is in another state',
    'The opportunity is already in that state.',
    'warning',
    'validation',
  ),
  DEVELOPMENT_OPPORTUNITY_CLOSED: entry(
    409,
    'Opportunity closed',
    'This opportunity no longer takes applications.',
    'warning',
    'validation',
  ),
  DEVELOPMENT_ALREADY_APPLIED: entry(
    409,
    'Already applied',
    'You have already applied for this opportunity.',
    'warning',
    'validation',
  ),
  DEVELOPMENT_PLAN_EMPTY: entry(
    400,
    'Plan has no steps',
    'Add at least one step before submitting.',
    'warning',
    'validation',
  ),
  DEVELOPMENT_NOTE_REQUIRED: entry(
    400,
    'Reason required',
    'Say why it is being sent back or declined.',
    'warning',
    'validation',
  ),
  DEVELOPMENT_ITEM_ONE_LINK: entry(
    400,
    'One link per step',
    'Link a step to a course or a certificate type, not both.',
    'warning',
    'validation',
  ),
  DEVELOPMENT_INVALID_DATE: entry(
    400,
    'Invalid date',
    'That is not a real date.',
    'warning',
    'validation',
  ),
  DEVELOPMENT_LINK_NOT_FOUND: entry(
    400,
    'Linked record not found',
    'A linked course or certificate type does not exist.',
    'warning',
    'validation',
  ),
  COMPETENCY_NAME_INVALID: entry(
    400,
    'Name required',
    'Give the competency a name.',
    'warning',
    'validation',
  ),
  COMPETENCY_LEVELS_INVALID: entry(
    400,
    'Levels are not valid',
    'Number the levels 1, 2, 3 without gaps and describe each one.',
    'warning',
    'validation',
  ),
  COMPETENCY_LEVELS_UNCHANGED: entry(
    409,
    'Descriptors unchanged',
    'Those descriptors are already the current version.',
    'warning',
    'validation',
  ),
  COMPETENCY_LEVELS_PROFILE_CONFLICT: entry(
    409,
    'A role profile needs a higher level',
    'A role profile expects a level above the new top level.',
    'warning',
    'validation',
  ),
  COMPETENCY_KEY_TAKEN: entry(
    409,
    'Competency exists',
    'A competency with that name already exists.',
    'warning',
    'validation',
  ),
  COMPETENCY_STATE: entry(
    409,
    'Competency is in another state',
    'The competency is already in that state.',
    'warning',
    'validation',
  ),
  KPI_FORMULA_INVALID: entry(
    400,
    'Formula is not valid',
    'Fix the formula and try again; each problem names where it is.',
    'warning',
    'validation',
  ),
  KPI_DEFINITION_INVALID: entry(
    400,
    'KPI definition is not valid',
    'Fix the highlighted fields and try again.',
    'warning',
    'validation',
  ),
  KPI_KEY_TAKEN: entry(
    409,
    'KPI exists',
    'A KPI with that name already exists.',
    'warning',
    'validation',
  ),
  KPI_STATE: entry(
    409,
    'KPI is in another state',
    'The KPI is already in that state.',
    'warning',
    'validation',
  ),
  KPI_VERSION_IMMUTABLE: entry(
    409,
    'Published versions are final',
    'A published version is never changed; start a new draft instead.',
    'warning',
    'validation',
  ),
  KPI_DRAFT_EXISTS: entry(
    409,
    'A draft already exists',
    'Finish or discard the open draft first.',
    'warning',
    'validation',
  ),
  KPI_FINANCIAL_FORBIDDEN: entry(
    403,
    'Financial KPI',
    'Financial measures are managed by someone who manages project costs.',
    'warning',
    'validation',
  ),
  KPI_ASSIGNMENT_INVALID: entry(
    400,
    'Scorecard is not valid',
    'Fix the highlighted fields and try again.',
    'warning',
    'validation',
  ),
  KPI_WEIGHT_TOTAL: entry(
    400,
    'Weights must total 100',
    'The weights of a scorecard must add up to 100 percent.',
    'warning',
    'validation',
  ),
  KPI_ASSIGNMENT_OVERLAP: entry(
    409,
    'Dates overlap',
    'The employee already has a scorecard in those dates; choose to replace it or change the dates.',
    'warning',
    'validation',
  ),
  KPI_ASSIGNMENT_RETROACTIVE: entry(
    400,
    'Start date has passed',
    'A scorecard cannot start in the past; choose today or a later date.',
    'warning',
    'validation',
  ),
  KPI_NOT_ELIGIBLE: entry(
    409,
    'Not eligible',
    'This employee is not eligible for one of the KPIs.',
    'warning',
    'validation',
  ),
  KPI_NOT_PUBLISHED: entry(
    409,
    'KPI is not published',
    'Only a published, active KPI can be assigned.',
    'warning',
    'validation',
  ),
  KPI_SOURCE_INVALID: entry(
    400,
    'Measurement source is not valid',
    'Fix the highlighted fields and try again.',
    'warning',
    'validation',
  ),
  KPI_MEASUREMENT_INVALID: entry(
    400,
    'Period is not valid',
    'Choose a period of at most 93 days that starts before it ends.',
    'warning',
    'validation',
  ),
  COMPETENCY_ARCHIVED: entry(
    409,
    'Competency archived',
    'The competency is archived. Restore it first.',
    'warning',
    'validation',
  ),
  COMPETENCY_UNKNOWN_SKILL: entry(
    400,
    'Skill not found',
    'That skill is not in the catalogue.',
    'warning',
    'validation',
  ),
  COMPETENCY_ARCHIVED_SKILL: entry(
    400,
    'Skill archived',
    'That skill is archived.',
    'warning',
    'validation',
  ),
  COMPETENCY_PROFILE_DUPLICATE: entry(
    409,
    'Profile exists',
    'That role already has this competency.',
    'warning',
    'validation',
  ),
  COMPETENCY_PROFILE_STATE: entry(
    409,
    'Profile is in another state',
    'The profile is already in that state.',
    'warning',
    'validation',
  ),
  COMPETENCY_PROFILE_UNKNOWN_COMPETENCY: entry(
    400,
    'Competency not found',
    'That competency does not exist.',
    'warning',
    'validation',
  ),
  COMPETENCY_PROFILE_UNKNOWN_TARGET: entry(
    400,
    'Target not found',
    'That level or work profile does not exist.',
    'warning',
    'validation',
  ),
  COMPETENCY_PROFILE_RANK_UNKNOWN: entry(
    400,
    'Level not found',
    'That level is not one of the competency levels.',
    'warning',
    'validation',
  ),
  DATABASE_CONSTRAINT_FAILED: entry(
    409,
    'Database constraint failed',
    'The change conflicts with existing related data.',
    'warning',
    'database',
  ),
  DATABASE_CONNECTION_FAILED: entry(
    503,
    'Database unavailable',
    'The database connection is currently unavailable.',
    'critical',
    'database',
    'Try again later.',
    true,
  ),
  DATABASE_TIMEOUT: entry(
    504,
    'Database timeout',
    'The database took too long to respond.',
    'error',
    'database',
    'Try again.',
    true,
  ),
  PRISMA_KNOWN_REQUEST_ERROR: entry(
    500,
    'Database request failed',
    'The database request could not be completed.',
    'error',
    'database',
  ),
  PRISMA_VALIDATION_ERROR: entry(
    400,
    'Database validation failed',
    'The database request contains invalid data.',
    'warning',
    'database',
  ),
  PRISMA_CONNECTION_ERROR: entry(
    503,
    'Database unavailable',
    'The database connection is currently unavailable.',
    'critical',
    'database',
    'Try again later.',
    true,
  ),
  EMAIL_SEND_FAILED: entry(
    502,
    'Email send failed',
    'The email provider could not send this message.',
    'error',
    'notification',
    'Try again later.',
    true,
  ),
  EMAIL_TEMPLATE_MISSING: entry(
    500,
    'Email template missing',
    'The required email template is not configured.',
    'error',
    'notification',
  ),
  NOTIFICATION_SEND_FAILED: entry(
    502,
    'Notification failed',
    'The notification could not be sent.',
    'error',
    'notification',
    'Try again later.',
    true,
  ),
  NOTIFICATION_RULE_NOT_FOUND: entry(
    404,
    'Notification rule not found',
    'That notification rule does not exist for this workspace.',
    'warning',
    'notification',
  ),
  NOTIFICATION_EVENT_NOT_CONFIGURABLE: entry(
    400,
    'Notification event is not configurable',
    'This notification is required or not yet available, and cannot be changed.',
    'warning',
    'notification',
  ),
  EMAIL_DELIVERY_LOG_NOT_RETRYABLE: entry(
    400,
    'Delivery cannot be retried',
    'This delivery cannot be retried in its current state.',
    'warning',
    'notification',
  ),
  FILE_UPLOAD_FAILED: entry(
    400,
    'File upload failed',
    'The file could not be uploaded.',
    'error',
    'file',
  ),
  FILE_DOWNLOAD_FAILED: entry(
    404,
    'File download failed',
    'The file could not be downloaded.',
    'error',
    'file',
  ),
  FILE_TOO_LARGE: entry(
    413,
    'File too large',
    'The selected file exceeds the allowed size.',
    'warning',
    'file',
  ),
  FILE_UNSUPPORTED_TYPE: entry(
    415,
    'Unsupported file type',
    'This file type is not supported.',
    'warning',
    'file',
  ),
  // Deliberately distinct from FILE_DOWNLOAD_FAILED. A 404 tells the operator
  // the document is gone; this tells them the object store is unreachable and
  // the document is almost certainly intact. Conflating the two sends an
  // incident down the wrong path, which is why the storage spec requires the
  // distinction rather than a generic failure.
  FILE_STORAGE_UNAVAILABLE: entry(
    503,
    'File storage unavailable',
    'Files cannot be stored or retrieved right now. No document has been lost.',
    'critical',
    'file',
    'Try again in a few minutes.',
    true,
  ),
  // The object store is misconfigured rather than merely unreachable. Never
  // retryable: retrying a misconfiguration only repeats it.
  FILE_STORAGE_MISCONFIGURED: entry(
    500,
    'File storage is not configured',
    'File storage is not configured correctly on this environment.',
    'critical',
    'file',
  ),
  INTEGRATION_FAILED: entry(
    502,
    'Integration failed',
    'The external integration request failed.',
    'error',
    'integration',
    'Try again later.',
    true,
  ),
  INTEGRATION_TIMEOUT: entry(
    504,
    'Integration timeout',
    'The external integration took too long to respond.',
    'error',
    'integration',
    'Try again.',
    true,
  ),
  INTEGRATION_UNAVAILABLE: entry(
    503,
    'Integration unavailable',
    'The external integration is currently unavailable.',
    'error',
    'integration',
    'Try again later.',
    true,
  ),
  /*
   * A provider callback that arrived before the record it is about exists.
   *
   * Distinct from `VALIDATION_FAILED`, which is what every 400 renders as and
   * which asserts the caller sent something malformed. Stripe's subscription
   * and invoice callbacks for a public self-service signup can beat tenant
   * provisioning to the database by a second or two, and answering those with
   * a 400 said the payload was invalid and raised the critical "a customer may
   * have paid without us knowing" alert on a payment that had in fact
   * succeeded (BUG-1543).
   *
   * `info` severity and `retryable`, because the provider redelivering it a
   * minute later is the resolution, not an escalation. The status is a 409
   * rather than a 2xx on purpose: the delivery genuinely has not been
   * processed, and Stripe's redelivery is what eventually writes the invoice
   * and payment rows.
   */
  INTEGRATION_EVENT_NOT_READY: entry(
    409,
    'Integration event arrived early',
    'The record this provider event refers to does not exist yet.',
    'info',
    'integration',
    'No action needed — the provider will deliver it again.',
    true,
  ),
  /*
   * A Stripe customer or subscription that cannot be mapped to exactly one
   * tenant (BUG-2462) — zero `CustomerAccount` matches, or more than one.
   *
   * Distinct from `VALIDATION_FAILED` for the same reason
   * `INTEGRATION_EVENT_NOT_READY` is: redelivering this event can never
   * resolve it, because nothing about Stripe retrying fixes an ambiguous or
   * missing tenant mapping. `StripeWebhookController` matches on this code to
   * acknowledge Stripe with `2xx` regardless, so the redelivery does not loop
   * forever — the stored `StripeWebhookEvent` row is durable, `FAILED`, and
   * queued for an operator instead. `retryable: false`: unlike the early-event
   * race, an operator reconciling the customer is what fixes this, not time.
   */
  STRIPE_CUSTOMER_UNMAPPED: entry(
    400,
    'Stripe customer could not be mapped',
    'This Stripe customer or subscription does not resolve to exactly one tenant.',
    'error',
    'integration',
    'Reconcile the Stripe customer account, then retry the stored webhook event.',
    false,
  ),
  /*
   * Payments DijiPeople prices itself and a provider such as Safepay executes.
   * Each names which step failed, because "checkout failed" is not something
   * support can act on.
   */
  PAYMENT_PROVIDER_NOT_CONFIGURED: entry(
    503,
    'Payment provider not configured',
    'Online payment for this currency is not available right now.',
    'error',
    'integration',
    'Contact support to complete your purchase.',
    false,
  ),
  PAYMENT_PROVIDER_REQUEST_FAILED: entry(
    502,
    'Payment provider request failed',
    'The payment provider did not accept the request. No payment was taken.',
    'error',
    'integration',
    'Try again in a few minutes.',
    true,
  ),
  PAYMENT_VERIFICATION_FAILED: entry(
    502,
    'Payment could not be verified',
    'The payment provider could not be reached to confirm this payment.',
    'warning',
    'integration',
    'The payment is re-checked automatically; refresh shortly.',
    true,
  ),
  PAYMENT_NOT_FOUND: entry(
    404,
    'Payment not found',
    'This payment does not exist.',
    'warning',
    'tenant',
  ),
  BILLING_PROMOTION_INVALID: entry(
    400,
    'Promotion code not valid',
    'This promotion code cannot be applied to this purchase.',
    'warning',
    'validation',
    'Check the code, or continue without it.',
  ),
  BILLING_CHECKOUT_IN_PROGRESS: entry(
    409,
    'Checkout already starting',
    'A checkout for this subscription is already being prepared.',
    'info',
    'tenant',
    'Wait a moment, then try again.',
    true,
  ),
  BILLING_INVOICE_NOT_PAYABLE: entry(
    409,
    'Invoice cannot be paid online',
    'This invoice is not open for online payment.',
    'warning',
    'tenant',
  ),
  AGENT_HEARTBEAT_FAILED: entry(
    502,
    'Agent heartbeat failed',
    'The desktop agent heartbeat could not be processed.',
    'error',
    'agent',
    'Try again later.',
    true,
  ),
  AGENT_SESSION_INVALID: entry(
    401,
    'Agent session invalid',
    'The desktop agent session is invalid.',
    'warning',
    'agent',
  ),
  AGENT_DEVICE_NOT_REGISTERED: entry(
    403,
    'Device not registered',
    'This device is not registered for agent access.',
    'warning',
    'agent',
  ),
  PAYROLL_PROCESSING_FAILED: entry(
    500,
    'Payroll processing failed',
    'Payroll processing could not be completed.',
    'error',
    'payroll',
  ),
  /*
   * BUG-4518. A timesheet restriction refuses the request on purpose. It is a
   * 403 with its own code so a client can tell "you are restricted until you
   * submit your timesheets" from "you lack permission" (ACCESS_DENIED) and from
   * "your session is gone" (401) — the last of which the guard used to send.
   */
  TIMESHEET_ACCESS_RESTRICTED: entry(
    403,
    'Timesheet access restricted',
    'Access is limited until outstanding timesheets are submitted.',
    'warning',
    'payroll',
    'Submit your outstanding timesheets to restore access.',
  ),
  // WP-06.S3 work-item links on a timesheet entry. Thrown by assertWorkItemLinks
  // with a specific message; the entries exist so the code reaches the browser
  // (which shows it beside the work item) instead of collapsing to VALIDATION_FAILED.
  TIMESHEET_WORK_ITEM_NOT_YOURS: entry(
    400,
    'Work item cannot be booked',
    'Time can only be booked to a work item you own or share, and that is not archived.',
    'warning',
    'payroll',
  ),
  TIMESHEET_WORK_ITEM_PROJECT: entry(
    400,
    'Work item is on another project',
    'The work item belongs to a different project than the entry.',
    'warning',
    'payroll',
  ),
  TIMESHEET_SUBMISSION_FAILED: entry(
    400,
    'Timesheet submission failed',
    'The timesheet could not be submitted.',
    'error',
    'payroll',
  ),
  LEAVE_REQUEST_FAILED: entry(
    400,
    'Leave request failed',
    'The leave request could not be processed.',
    'error',
    'payroll',
  ),
  POLICY_RESOLUTION_FAILED: entry(
    500,
    'Policy resolution failed',
    'The applicable policy could not be resolved.',
    'error',
    'payroll',
  ),
  SETTINGS_KEY_UNSUPPORTED: entry(
    400,
    'Unsupported setting',
    'This setting key is not supported.',
    'warning',
    'settings',
  ),
  SETTINGS_SAVE_FAILED: entry(
    400,
    'Settings save failed',
    'The settings could not be saved.',
    'error',
    'settings',
  ),
  CONFIGURATION_MISSING: entry(
    500,
    'Configuration missing',
    'Required system configuration is missing.',
    'critical',
    'settings',
  ),
  /*
   * ADR-0027 — platform number sequences. NOT_CONFIGURED is the allocation
   * path (a record could not be numbered because its sequence row is absent,
   * which seed:config should have prevented); NOT_FOUND is the settings
   * screen asking for a key that does not exist.
   */
  NUMBER_SEQUENCE_NOT_CONFIGURED: entry(
    500,
    'Numbering not configured',
    'The number sequence for this record type is not configured, so the record was not created.',
    'critical',
    'settings',
    'Contact the platform administrator.',
  ),
  NUMBER_SEQUENCE_NOT_FOUND: entry(
    404,
    'Number sequence not found',
    'This number sequence does not exist.',
    'warning',
    'settings',
  ),
  NUMBER_SEQUENCE_INVALID: entry(
    400,
    'Invalid number format',
    'Check the prefix, separator, suffix and padding, then save again.',
    'warning',
    'validation',
  ),
  NUMBER_SEQUENCE_NEXT_VALUE_LOWERED: entry(
    400,
    'Next number can only increase',
    'The next number cannot be lower than the number the sequence would issue now, because that would reuse a number already issued.',
    'warning',
    'validation',
  ),
  /*
   * ADR-0026 — partner status moves only through lifecycle actions. The first
   * code is a status sent as a field (an edit, or the record header); the
   * second is an action that would move a partner who has already been live
   * back into the application or agreement funnel.
   */
  PARTNER_STATUS_ACTION_REQUIRED: entry(
    400,
    'Status changes through actions',
    'A partner’s status changes only through its lifecycle actions, such as Start review, Activate partner, Suspend or Deactivate.',
    'warning',
    'validation',
    'Use the action for the change you want from the record’s command bar.',
  ),
  PARTNER_ACTION_NOT_AVAILABLE: entry(
    409,
    'Action not available',
    'This action is not available in the partner’s current status.',
    'warning',
    'validation',
    'Refresh the record to see the actions available now.',
  ),
  PARTNER_ALREADY_LIVE: entry(
    409,
    'Partner is already live',
    'This partner has already been activated, so this step would move it back into the application funnel.',
    'warning',
    'validation',
    'Use Suspend, Deactivate or Reactivate instead.',
  ),
  /*
   * ADR-0026. Start review, Approve, Reject and Request information decide a
   * partner application. A partner an operator created in the console has none
   * and takes the agreement-first path; these used to fail for it with a bare
   * 400 the console showed as a generic validation failure.
   */
  PARTNER_INQUIRY_REQUIRED: entry(
    409,
    'No partner application to review',
    'This partner was created by an operator and has no partner application to review. Create an agreement to continue.',
    'warning',
    'validation',
    'Use Create agreement on the partner record to continue.',
  ),
  /*
   * ADR-0026 D3 — partner commissions are operator-created ledger entries
   * (EXECPLAN-0055 WP-06): their status moves Pending → Approved → Payable →
   * Paid (Void until paid), a linked lead/customer/invoice must belong to the
   * partner, and an entry needs a rate of its own or a configured default.
   */
  PARTNER_COMMISSION_TRANSITION_NOT_ALLOWED: entry(
    409,
    'Commission status change not allowed',
    'A commission moves Pending → Approved → Payable → Paid, and can be voided until it is paid.',
    'warning',
    'validation',
    'Refresh the commission to see the actions available now.',
  ),
  PARTNER_COMMISSION_LINK_INVALID: entry(
    400,
    'Linked record does not belong to this partner',
    'A commission can cite only a lead, customer or invoice that exists and is attributed to the same partner.',
    'warning',
    'validation',
    'Choose a record this partner referred, or leave the link empty.',
  ),
  /*
   * EXECPLAN-0055 WP-08. Partner contacts are portal-user rows, and portal
   * sign-in is keyed on email across every partner.
   */
  PARTNER_CONTACT_EMAIL_IN_USE: entry(
    409,
    'Email already in use',
    'This email already belongs to a partner contact.',
    'warning',
    'validation',
    'Use a different email address for this contact.',
  ),
  /*
   * TASK-0037. Only a contact that never activated portal access can be
   * removed; one that did is a login with an access history, which is kept.
   */
  PARTNER_CONTACT_HAS_PORTAL_ACCESS: entry(
    409,
    'Contact has portal access',
    'This contact has activated partner portal access and cannot be removed.',
    'warning',
    'validation',
    'Suspend or deactivate the partner to end portal access.',
  ),
  PARTNER_COMMISSION_RATE_REQUIRED: entry(
    400,
    'Commission rate required',
    'This partner has no default commission configured, so the commission needs a rate of its own.',
    'warning',
    'validation',
    'Enter a commission rate, or set the partner’s default commission first.',
  ),
  PLATFORM_CURRENCY_NOT_ENABLED: entry(
    400,
    'Currency not enabled',
    'This currency is not enabled for the platform. Choose an enabled currency.',
    'warning',
    'validation',
  ),
  RATE_LIMIT_EXCEEDED: entry(
    429,
    'Rate limit exceeded',
    'Too many requests were sent in a short time.',
    'warning',
    'network',
    'Wait and try again.',
    true,
  ),
  /*
   * TASK-0032. Codes thrown by MFA (ADR-0019), platform authorization
   * (ADR-0018), agreements (ADR-0020) and the platform audit trail. Without an
   * entry here the exception filter keeps the message but replaces the code
   * with a status-derived generic one, so a client could never tell, say, an
   * expired sign-in challenge from a wrong code.
   */
  ADMIN_AUTH_INVALID_CREDENTIALS: entry(
    401,
    'Invalid admin credentials',
    'The email or password is not correct, or the account cannot sign in right now.',
    'warning',
    'auth',
  ),
  AUTH_MFA_CHALLENGE_INVALID: entry(
    401,
    'Sign-in expired',
    'This sign-in has expired or was already used. Sign in again.',
    'warning',
    'auth',
    'Sign in again.',
  ),
  AUTH_MFA_CODE_INVALID: entry(
    401,
    'Invalid code',
    'That code is not valid. Check your authenticator app and try again.',
    'warning',
    'auth',
    'Enter the current code from your authenticator app.',
  ),
  MFA_CODE_INVALID: entry(
    400,
    'Invalid code',
    'That code does not match. Enter the current code from your authenticator app.',
    'warning',
    'auth',
  ),
  MFA_ALREADY_ENABLED: entry(
    409,
    'Two-factor authentication already on',
    'Two-factor authentication is already turned on for this account.',
    'info',
    'auth',
  ),
  MFA_NOT_ENABLED: entry(
    400,
    'Two-factor authentication is off',
    'Two-factor authentication is not turned on for this account.',
    'info',
    'auth',
  ),
  MFA_SETUP_NOT_STARTED: entry(
    400,
    'Setup not started',
    'Start two-factor setup before entering a code.',
    'warning',
    'auth',
  ),
  MFA_SETUP_SUPERSEDED: entry(
    409,
    'Setup restarted',
    'Two-factor setup was restarted elsewhere. Scan the newest QR code.',
    'warning',
    'auth',
  ),
  MFA_FACTOR_REQUIRED: entry(
    400,
    'Code required',
    'Enter an authenticator code or a recovery code.',
    'warning',
    'validation',
  ),
  MFA_RESET_SELF: entry(
    400,
    'Cannot reset your own two-factor authentication',
    'Turn two-factor authentication off from your own security settings instead.',
    'warning',
    'auth',
  ),
  MFA_ENCRYPTION_UNAVAILABLE: entry(
    503,
    'Two-factor authentication unavailable',
    'Two-factor authentication cannot be set up until the server encryption key is configured.',
    'critical',
    'settings',
  ),
  CURRENT_PASSWORD_INVALID: entry(
    400,
    'Current password incorrect',
    'Your current password is not correct.',
    'warning',
    'auth',
  ),
  ACCOUNT_NOT_FOUND: entry(
    404,
    'Account not found',
    'The account was not found.',
    'warning',
    'user',
  ),
  PLATFORM_PERMISSION_DENIED: entry(
    403,
    'Platform permission required',
    'Your platform role does not allow this action.',
    'warning',
    'rbac',
  ),
  PLATFORM_MONITORING_PERMISSION_REQUIRED: entry(
    403,
    'Monitoring permission required',
    'Your platform role does not include monitoring access.',
    'warning',
    'rbac',
  ),
  PLATFORM_ROLE_NOT_ASSIGNABLE: entry(
    400,
    'Role cannot be assigned',
    'This platform role is retired and cannot be given to a user.',
    'warning',
    'rbac',
  ),
  // Support-case lifecycle refusals (WS11). Expected operator outcomes, each
  // thrown with a specific message the filter keeps; the entry exists so the
  // code survives to the client instead of collapsing into VALIDATION_FAILED.
  SUPPORT_CASE_TRANSITION_NOT_ALLOWED: entry(
    400,
    'Status change not allowed',
    'The case cannot move to that status from its current status.',
    'warning',
    'validation',
  ),
  SUPPORT_CASE_TRANSITION_REQUIRES_INFO: entry(
    400,
    'More information required',
    'That status change needs additional information before it can be made.',
    'warning',
    'validation',
  ),
  SUPPORT_CASE_CLOSURE_CONFIRMATION_REQUIRED: entry(
    400,
    'Closure confirmation required',
    'Support settings require the closure to be confirmed before the case is closed.',
    'warning',
    'validation',
  ),
  SUPPORT_CASE_LOCKED: entry(
    400,
    'Case is closed',
    'A closed or cancelled case cannot be edited. Reopen it first.',
    'warning',
    'validation',
  ),
  SUPPORT_CASE_MERGED_READ_ONLY: entry(
    400,
    'Case was merged',
    'This case was merged into another case and is read-only.',
    'warning',
    'validation',
  ),
  SUPPORT_CASE_ESCALATION_LIMIT: entry(
    400,
    'Escalation limit reached',
    'The case is already at the highest escalation level.',
    'warning',
    'validation',
  ),
  SUPPORT_CASE_OWNER_INVALID: entry(
    400,
    'Owner cannot be assigned',
    'The selected user or team is not active or does not exist.',
    'warning',
    'validation',
  ),
  SUPPORT_CASE_TENANT_CUSTOMER_MISMATCH: entry(
    400,
    'Tenant does not belong to customer',
    'The selected tenant belongs to a different customer.',
    'warning',
    'validation',
  ),
  SUPPORT_CASE_TENANT_NOT_FOUND: entry(
    400,
    'Tenant not found',
    'The selected tenant does not exist.',
    'warning',
    'validation',
  ),
  SUPPORT_CASE_CUSTOMER_NOT_FOUND: entry(
    400,
    'Customer not found',
    'The selected customer does not exist.',
    'warning',
    'validation',
  ),
  SUPPORT_CASE_MERGE_SELF: entry(
    400,
    'Cannot merge a case into itself',
    'Choose a different case to merge into.',
    'warning',
    'validation',
  ),
  SUPPORT_CASE_MERGE_REFUSED: entry(
    400,
    'Merge not allowed',
    'One of the cases is closed, cancelled, already merged, or belongs to a different customer.',
    'warning',
    'validation',
  ),
  SUPPORT_CASE_RELATION_SELF: entry(
    400,
    'Cannot link a case to itself',
    'Choose a different case to link.',
    'warning',
    'validation',
  ),
  SUPPORT_CASE_RELATION_EXISTS: entry(
    409,
    'Cases already linked',
    'These cases already have a link of that type.',
    'warning',
    'validation',
  ),
  SUPPORT_CASE_RELATION_CYCLE: entry(
    400,
    'Link would create a cycle',
    'That link would make the cases depend on each other in a loop.',
    'warning',
    'validation',
  ),
  SUPPORT_CASE_RELATION_SCOPE_MISMATCH: entry(
    400,
    'Cases belong to different customers',
    'Only cases for the same customer can be linked.',
    'warning',
    'validation',
  ),
  PLATFORM_TEAM_NAME_TAKEN: entry(
    409,
    'Team name taken',
    'A team with that name already exists.',
    'warning',
    'access',
  ),
  PLATFORM_TEAM_IN_USE: entry(
    409,
    'Team in use',
    'The team is still referenced by support cases or assignment rules.',
    'warning',
    'access',
  ),
  PLATFORM_TEAM_NOT_FOUND: entry(
    404,
    'Team not found',
    'That team does not exist or has been archived.',
    'warning',
    'access',
  ),
  PLATFORM_TEAM_MEMBER_NOT_FOUND: entry(
    404,
    'Team member not found',
    'That person is not on this team.',
    'warning',
    'access',
  ),
  PLATFORM_TEAM_MEMBER_EXISTS: entry(
    409,
    'Already a member',
    'That person is already on this team.',
    'warning',
    'access',
  ),
  PLATFORM_TEAM_USE_ARCHIVE: entry(
    400,
    'Archive the team',
    'A team is deactivated by archiving it.',
    'warning',
    'access',
  ),
  PLATFORM_TEAM_REASSIGN_SELF: entry(
    400,
    'Choose another team',
    'Work must move to a different team.',
    'warning',
    'access',
  ),
  PLATFORM_USER_NOT_FOUND: entry(
    404,
    'Platform user not found',
    'That platform user does not exist.',
    'warning',
    'access',
  ),
  PLATFORM_USER_NOT_ACTIVE: entry(
    400,
    'User is not active',
    'Only active platform users can be on a team.',
    'warning',
    'access',
  ),
  PLATFORM_AUDIT_TRAIL_USE_DEDICATED_ENDPOINT: entry(
    400,
    'Use the platform audit trail',
    'Platform audit events are read from the platform audit trail.',
    'info',
    'access',
  ),
  TENANT_STATUS_REQUIRES_LIFECYCLE_ACTION: entry(
    400,
    'Use a lifecycle action',
    'A tenant status is changed through its lifecycle actions, which record a reason.',
    'warning',
    'tenant',
  ),
  CONTRACT_TEMPLATE_PLACEHOLDER_OUT_OF_CONTEXT: entry(
    400,
    'Placeholder not available for this agreement type',
    'The template uses a placeholder this agreement type cannot resolve.',
    'warning',
    'validation',
  ),
  CONTRACT_PLACEHOLDER_UNRESOLVABLE_CONTEXT: entry(
    400,
    'Placeholder cannot be resolved',
    'A required placeholder refers to a record this agreement is not linked to.',
    'warning',
    'validation',
  ),
  /*
   * Catalogued so the response keeps its own code instead of collapsing into
   * VALIDATION_FAILED: the Create Agreement dialog tells "enter the signer"
   * apart from "pick another template" by it, and the error log classifies it
   * as an expected outcome rather than an incident (expected-protocol-outcome).
   */
  CONTRACT_SOURCE_CANNOT_FILL_TEMPLATE: entry(
    400,
    'Template cannot be filled from this record',
    'The chosen record does not carry every field this template requires.',
    'warning',
    'validation',
  ),
  CONTRACT_SIGNER_REQUIRES_CUSTOMER: entry(
    400,
    'Signer needs a customer account',
    'A signer can only be recorded for a record linked to a customer account.',
    'warning',
    'validation',
  ),
  CONTRACT_DUPLICATE_AGREEMENT: entry(
    409,
    'Agreement already exists',
    'An open agreement of this type already exists for the same counterparty.',
    'warning',
    'validation',
  ),
  CONTRACT_SIGNATURE_FIELD_NOT_EDITABLE: entry(
    400,
    'Signature field cannot be entered',
    'Signature marks, names and dates are filled when each party signs.',
    'warning',
    'validation',
  ),
  CONTRACT_TEMPLATE_GATE_INVALID: entry(
    400,
    'Lifecycle gate not supported',
    'Choose one of the lifecycle gates this agreement type can serve.',
    'warning',
    'validation',
  ),
  CONTRACT_TEMPLATE_SIGNER_ROLES_INVALID: entry(
    400,
    'Signer roles not supported',
    'Choose at least one of the supported signer roles for this template.',
    'warning',
    'validation',
  ),
  CONTRACT_DOCUMENT_CONTENT_INVALID: entry(
    400,
    'Document content needs attention',
    'The document has broken placeholders or unresolved confirmation notes that must be fixed first.',
    'warning',
    'validation',
  ),
  CONTRACT_REQUIRED_TERMS_MISSING: entry(
    400,
    'Agreement terms incomplete',
    'Some terms this agreement requires are missing or invalid. Complete them in the document fields, then send again.',
    'warning',
    'validation',
  ),
  CONTRACT_TEMPLATE_VERSION_LOCKED: entry(
    409,
    'Template version cannot be edited',
    'Published versions and versions used by agreements are kept unchanged. Edit a new draft instead.',
    'warning',
    'validation',
  ),
  // ITEM-0201: an admin record page saved a copy someone else had since changed.
  RECORD_CHANGED_SINCE_OPENED: entry(
    409,
    'Record changed by someone else',
    'Reload the record to see the latest changes, then make your edit again.',
    'warning',
    'validation',
  ),
  NETWORK_ERROR: entry(
    503,
    'Network error',
    'The system could not reach a required network service.',
    'error',
    'network',
    'Try again later.',
    true,
  ),
  SYSTEM_UNEXPECTED_ERROR: entry(
    500,
    'Unexpected error',
    'An unexpected system error occurred.',
    'error',
    'system',
    'Try again later.',
    true,
  ),
  SYSTEM_MAINTENANCE: entry(
    503,
    'System maintenance',
    'The system is temporarily unavailable for maintenance.',
    'info',
    'system',
    'Try again later.',
    true,
  ),
  SYSTEM_CONFIGURATION_ERROR: entry(
    500,
    'System configuration error',
    'The system configuration is invalid or incomplete.',
    'critical',
    'system',
  ),

  // --- application release publishing --------------------------------------
  //
  // Publishing is machine-to-machine: the caller is a developer CLI or a CI
  // job, never a person filling in a form. The descriptions are therefore
  // written for whoever reads a failed pipeline log, and each one says what to
  // do next rather than only what went wrong.
  RELEASE_PUBLISH_UNAUTHORIZED: entry(
    401,
    'Release publishing not authorised',
    'The release publishing credential is missing, malformed or does not match this environment.',
    'warning',
    'auth',
    'Set DIJIPEOPLE_RELEASE_TOKEN to the value configured on the target environment.',
  ),
  RELEASE_ENVIRONMENT_MISMATCH: entry(
    400,
    'Release environment mismatch',
    'The environment named by the publisher does not match the environment this API is running as.',
    'error',
    'validation',
    'Re-run with --environment set to the environment the target API actually runs as.',
  ),
  RELEASE_ARTIFACT_INVALID: entry(
    400,
    'Release artefact invalid',
    'The uploaded artefact is missing, empty, too large, or did not match the checksum the publisher calculated.',
    'error',
    'file',
    'Rebuild the package and publish again.',
  ),
  RELEASE_METADATA_INVALID: entry(
    400,
    'Release metadata invalid',
    'The release descriptor names an unknown application, channel, platform, architecture or version.',
    'error',
    'validation',
  ),
  /*
   * Customization package ALM — TASK-0033. Each carries its full issue list in
   * `details.issues`, because "import failed" with no reason is the failure
   * mode the whole import flow exists to prevent.
   */
  PACKAGE_READ_ONLY: entry(
    400,
    'This package cannot be changed here',
    'DijiPeople Core and packages installed from another environment are read-only in this workspace.',
    'warning',
    'settings',
    'Make the change in the environment the package is authored in, or detach the installed package first.',
  ),
  PACKAGE_VALIDATION_FAILED: entry(
    400,
    'Package validation found blocking errors',
    'The package cannot be released until every error-level validation issue is resolved.',
    'warning',
    'validation',
    'Open the package Validation tab and resolve each error.',
  ),
  PACKAGE_VERSION_CONFLICT: entry(
    409,
    'This package version already exists',
    'A released package version is immutable. Releasing it again, or releasing a lower version, is refused.',
    'warning',
    'validation',
    'Choose a higher version number.',
  ),
  PACKAGE_IMPORT_BLOCKED: entry(
    409,
    'The package cannot be imported',
    'The import plan contains blocking conflicts, missing dependencies or incompatibilities. Nothing was changed.',
    'warning',
    'validation',
    'Resolve each blocking item in the import plan, then analyze the package again.',
  ),
  PACKAGE_IMPORT_STALE: entry(
    409,
    'This workspace changed since the package was analyzed',
    'The import plan no longer matches the workspace. Nothing was changed.',
    'warning',
    'validation',
    'Analyze the package again and review the new plan.',
    true,
  ),
  PACKAGE_IMPORT_FAILED: entry(
    422,
    'The package import failed and was rolled back',
    'A component could not be applied. The whole import was rolled back, so the workspace is unchanged.',
    'error',
    'settings',
    'Review the failed component in the deployment history.',
  ),
  PACKAGE_UNINSTALL_BLOCKED: entry(
    409,
    'The package cannot be uninstalled',
    'Another package or customization depends on it, or it owns records that uninstalling would orphan.',
    'warning',
    'validation',
    'Remove what depends on it first, or detach the package to keep its components.',
  ),
  RELEASE_VERSION_CONFLICT: entry(
    409,
    'Release already published with different content',
    'A release already exists for this application, version, platform, architecture and channel, and its artefact differs from the one being published.',
    'error',
    'validation',
    'Publish a new version. A released version is immutable and is never replaced in place.',
  ),
  RELEASE_REGISTRATION_FAILED: entry(
    500,
    'Release registration failed',
    'The artefact was uploaded but the release record could not be created.',
    'critical',
    'system',
    'Check the compensation details in the response before publishing again.',
    true,
  ),
  RELEASE_VERIFICATION_FAILED: entry(
    500,
    'Release verification failed',
    'The release record was created but reading it back did not return the expected artefact.',
    'critical',
    'system',
    'Do not announce this release. Disable it and investigate before republishing.',
  ),
  RELEASE_SOURCE_NOT_FOUND: entry(
    404,
    'Release not found',
    'No published release matches the application, version, platform, architecture and channel given.',
    'error',
    'validation',
  ),
  // BUG-2888 — an externally hosted AGENT_DESKTOP release with no sha512 was
  // accepted, listed and downloadable, and silently absent from the
  // electron-updater feed for ever (`update-feed.service.ts` only ever
  // advertises `checksumSha512: { not: null }`). Refusing at publish time turns
  // that silent gap into an error the operator sees immediately, instead of one
  // nobody notices until the second version ships.
  RELEASE_SHA512_REQUIRED: entry(
    400,
    'Release cannot serve the update feed',
    'AGENT_DESKTOP releases on the STABLE channel must carry a checksumSha512, or electron-updater will never see them — the update feed only advertises releases it can verify.',
    'error',
    'validation',
    'Supply checksumSha512 (a 128-character hex SHA-512 digest) when publishing, or publish through the storage-backed CLI pipeline, which computes it automatically.',
  ),
  LEGAL_VERSION_NOT_FOUND: entry(
    404,
    'Legal document version not found',
    'No legal document version matches that identifier.',
    'error',
    'validation',
  ),
  LEGAL_VERSION_IMMUTABLE: entry(
    409,
    'Published legal versions cannot be edited',
    'This version has been published and is the evidence behind every acknowledgement that names it. Publish a new version instead of changing this one.',
    'warning',
    'validation',
    'Create a new draft version and publish that.',
  ),
  MODULE_RECONCILE_NOT_AUTHORIZED: entry(
    403,
    'Applying module reconciliation needs explicit confirmation',
    "Reconciliation changes a workspace's module metadata. It runs as a dry run unless the workspace slug is retyped, and a production workspace additionally needs the owner authorization reference.",
    'warning',
    'access',
    'Run a dry run first, then repeat with confirmTenantSlug (and authorizationRef for production).',
  ),
  CUSTOM_RECORD_IMMUTABLE: entry(
    409,
    "This module's records cannot be changed",
    'Records in this module are historical and are never edited, deactivated or removed. Create a new record to record a correction.',
    'warning',
    'validation',
    'Create a new record instead.',
  ),
  CUSTOM_RECORD_DELETE_NOT_ALLOWED: entry(
    409,
    "This module's records cannot be deleted",
    'Records in this module are setup data other records may rely on. Deactivate the record to retire it.',
    'warning',
    'validation',
    'Deactivate the record instead.',
  ),
  LEGAL_VERSION_NOT_DRAFT: entry(
    409,
    'That version is not a draft',
    'Only a draft version can be published.',
    'warning',
    'validation',
  ),
  LEGAL_VERSION_HAS_PLACEHOLDERS: entry(
    409,
    'That version still has unfilled blanks',
    'Fill every {{PLACEHOLDER}} before publishing. The contracting party — legal entity name, registration number, registered office, tax number and jurisdiction — is left blank deliberately until it is known, and a published document must never show one.',
    'warning',
    'validation',
  ),
  // --- self-service attendance refusals ------------------------------------
  /*
   * BUG-2332. These are reason codes `AttendanceWebAttendanceService` and
   * `AttendanceGeofenceService` already emit, and which `attendance.service.ts`
   * already puts on the wire as `{ code, errorCode }` — but none of them
   * existed here, so `HttpExceptionFilter.mapLegacyCode` failed `isErrorCode`
   * and fell through to its `statusCode === 422 → VALIDATION_FAILED` default.
   * Every attendance refusal reached the browser as VALIDATION_FAILED.
   *
   * The consequence was not cosmetic. `classifyAttendanceFailure` in
   * apps/web/lib/attendance/attendance-outcome.ts routes on exactly these
   * codes, and an unrecognised code deliberately falls through to `unexpected`,
   * which raises the platform's technical error dialog. So an employee refused
   * for an ordinary policy reason — "your work arrangement is on-site only" —
   * was shown "ERROR VALIDATION_FAILED", a reference id and a "Download log"
   * button. That is precisely the defect the header comment on
   * attendance-outcome.ts says it exists to prevent: the classifier was right,
   * and was never reached, because the code it switches on had been erased one
   * layer below it.
   *
   * The messages here are fallbacks only. The filter prefers the thrown
   * payload's own message, which names the employee's work site and distance
   * and is far more specific than anything a static catalog can say.
   */
  WORK_SITE_REQUIRES_DEVICE: entry(
    422,
    'Use an attendance device at this work site',
    'Attendance at this work site must be recorded on an attendance device.',
    'warning',
    'attendance',
    'Use the attendance machine at your work site.',
  ),
  WORK_SITE_REQUIRES_DEVICE_FALLBACK_AVAILABLE: entry(
    422,
    'Use an attendance device at this work site',
    'Attendance here is normally recorded on a device, but you may request web attendance instead.',
    'warning',
    'attendance',
    'Use the attendance machine, or submit a web attendance request.',
  ),
  WORK_SITE_ATTENDANCE_DISABLED: entry(
    422,
    'This work site is not accepting attendance',
    'Attendance recording is switched off for this work site.',
    'warning',
    'attendance',
    'Contact your HR administrator.',
  ),
  WORK_MODE_DISALLOWS_REMOTE: entry(
    422,
    'Remote check-in is not available for you',
    'Your work arrangement is on-site only, so attendance cannot be recorded away from a work site.',
    'warning',
    'attendance',
    'Check in at your work site, or ask your manager to record this attendance.',
  ),
  WORK_MODE_DISALLOWS_OFFICE: entry(
    422,
    'Office check-in is not available for you',
    'Your work arrangement does not include attendance from this work site.',
    'warning',
    'attendance',
    'Check in from your usual place of work.',
  ),
  WEB_ATTENDANCE_DISABLED: entry(
    422,
    'Web attendance is switched off',
    'This organisation does not accept attendance from the web app.',
    'warning',
    'attendance',
    'Use an attendance device, or ask your manager to record this attendance.',
  ),
  REMOTE_REQUIRES_APPROVAL: entry(
    422,
    'Remote attendance needs approval',
    'Remote attendance must be approved before it can be recorded.',
    'warning',
    'attendance',
    'Submit a request for your manager to review.',
  ),
  METHOD_NOT_ALLOWED: entry(
    422,
    'This attendance method is not available here',
    'This work site does not accept attendance recorded this way.',
    'warning',
    'attendance',
    'Use a method this work site accepts.',
  ),
  UNAUTHORIZED_WORK_SITE: entry(
    422,
    'You are not assigned to this work site',
    'Attendance can only be recorded at a work site you are assigned to.',
    'warning',
    'attendance',
    'Contact your HR administrator if this is wrong.',
  ),
  ACCURACY_TOO_LOW: entry(
    422,
    'Your location could not be verified accurately enough',
    'The position your device reported is less precise than this work site requires.',
    'warning',
    'attendance',
    'Turn on Precise Location or move somewhere with a better signal, then try again.',
    true,
  ),
  COORDINATES_INVALID: entry(
    422,
    'The reported location could not be read',
    'The coordinates the device sent are not a usable position.',
    'warning',
    'attendance',
    'Check that location services are enabled and try again.',
    true,
  ),
  LOCATION_UNUSABLE: entry(
    422,
    'Your location could not be used',
    'The position captured for this attempt cannot be matched to a work site.',
    'warning',
    'attendance',
    'Check that location services are enabled and try again.',
    true,
  ),

  // ── Reports & Analytics (TASK-0028) ────────────────────────────────────
  //
  // The reporting engine resolves client input against an allow-listed
  // semantic registry. These codes are how a rejection says which rule it hit,
  // which matters more here than elsewhere: a report builder is a surface where
  // users legitimately construct queries that turn out to be invalid, and
  // "something went wrong" gives them nothing to correct.
  REPORT_SOURCE_UNKNOWN: entry(
    400,
    'Unknown report data source',
    'That reporting area does not exist or is not available to this tenant.',
    'warning',
    'validation',
  ),
  REPORT_SOURCE_FORBIDDEN: entry(
    403,
    'Reporting area not permitted',
    'You do not have access to the underlying records for this reporting area.',
    'warning',
    'access',
  ),
  REPORT_FIELD_UNKNOWN: entry(
    400,
    'Unknown report field',
    'One of the selected fields is not available for this reporting area.',
    'warning',
    'validation',
  ),
  REPORT_FIELD_FORBIDDEN: entry(
    403,
    'Field not permitted',
    'One of the selected fields is restricted and cannot be included.',
    'warning',
    'access',
  ),
  REPORT_FILTER_INVALID: entry(
    400,
    'Invalid report filter',
    'Adjust the filter and try again.',
    'warning',
    'validation',
  ),
  REPORT_DEFINITION_INVALID: entry(
    400,
    'Invalid report definition',
    'The report could not be saved because part of its definition is not valid.',
    'warning',
    'validation',
  ),
  REPORT_NOT_FOUND: entry(
    404,
    'Report not found',
    'The requested report could not be found.',
    'warning',
    'validation',
  ),
  REPORT_EXPORT_TOO_LARGE: entry(
    400,
    'Export too large',
    'Narrow the period or the filters and export again.',
    'warning',
    'validation',
  ),
  REPORT_EXPORT_NOT_READY: entry(
    409,
    'Export not ready',
    'The export is still being generated. Try again shortly.',
    'info',
    'system',
    undefined,
    true,
  ),
  REPORT_EXPORT_FAILED: entry(
    500,
    'Export failed',
    'The export could not be generated. The failure has been recorded.',
    'error',
    'system',
  ),
  REPORT_SCHEDULE_INVALID: entry(
    400,
    'Invalid report schedule',
    'Check the frequency, time and recipients, then save again.',
    'warning',
    'validation',
  ),
  REPORT_SCHEDULE_RECIPIENT_FORBIDDEN: entry(
    403,
    'Recipient not permitted',
    'A recipient cannot receive this report because they lack access to its data.',
    'warning',
    'access',
  ),
  /*
   * EXECPLAN-0055 WP-05 (D6) — the partner onboarding invitation. Each refusal
   * names its own cause, because the operator's next step differs: reactivate,
   * fix the contact email, wait, or check the platform email provider.
   */
  PARTNER_ALREADY_ONBOARDED: entry(
    409,
    'Partner already onboarded',
    'This partner has already submitted onboarding or been activated, so an onboarding link is not needed.',
    'warning',
    'validation',
  ),
  PARTNER_INVITATION_NOT_ALLOWED: entry(
    409,
    'Onboarding link not available',
    'An onboarding link cannot be sent to a partner that is suspended, inactive, terminated or rejected.',
    'warning',
    'validation',
    'Reactivate the partner first if it should continue.',
  ),
  PARTNER_ONBOARDING_AGREEMENT_REQUIRED: entry(
    400,
    'Agreement not executed',
    'The required partner agreement must be fully executed before the onboarding link is sent.',
    'warning',
    'validation',
  ),
  PARTNER_ONBOARDING_CONTACT_MISSING: entry(
    400,
    'No onboarding contact email',
    'The partner has no contact email to send the onboarding link to.',
    'warning',
    'validation',
    'Add the partner’s email address, then send the link again.',
  ),
  PARTNER_ONBOARDING_CONTACT_INVALID: entry(
    400,
    'Invalid onboarding contact email',
    'The partner’s contact email is not a valid email address.',
    'warning',
    'validation',
    'Correct the partner’s email address, then send the link again.',
  ),
  PARTNER_INVITATION_COOLDOWN: entry(
    429,
    'Onboarding link sent recently',
    'An onboarding link was sent to this partner moments ago.',
    'warning',
    'validation',
    'Wait a minute before sending another link.',
    true,
  ),
  PARTNER_INVITATION_DELIVERY_FAILED: entry(
    502,
    'Onboarding email not delivered',
    'The onboarding email could not be delivered by the platform email provider. The partner was not marked as invited.',
    'error',
    'notification',
    'Check the platform email settings, then send the link again.',
    true,
  ),
  /*
   * The public side of the same link. An unknown, replaced and never-issued
   * link read identically, so the page reveals nothing about which partners
   * exist; expired and closed only ever reach someone holding a real link.
   */
  PARTNER_ONBOARDING_LINK_INVALID: entry(
    404,
    'Onboarding link not valid',
    'This onboarding link is not valid. It may have been replaced by a newer link.',
    'warning',
    'validation',
    'Use the most recent onboarding email, or ask the DijiPeople partner team for a new link.',
  ),
  PARTNER_ONBOARDING_LINK_EXPIRED: entry(
    410,
    'Onboarding link expired',
    'This onboarding link has expired.',
    'warning',
    'validation',
    'Ask the DijiPeople partner team to send a new link.',
  ),
  PARTNER_ONBOARDING_CLOSED: entry(
    409,
    'Onboarding already decided',
    'This onboarding application has already been approved or rejected, so the link no longer accepts changes.',
    'warning',
    'validation',
  ),
  ANNOUNCEMENT_NOT_FOUND: entry(
    404,
    'Announcement not found',
    'The announcement does not exist, is not published, has expired, or is not addressed to you.',
    'warning',
    'validation',
  ),
  ANNOUNCEMENT_AUDIENCE_TARGET_INVALID: entry(
    400,
    'Audience not valid',
    'A department, team or role in the audience is missing or does not exist for this organisation.',
    'warning',
    'validation',
  ),
  ANNOUNCEMENT_SCHEDULE_INVALID: entry(
    400,
    'Schedule not valid',
    'The publish time or expiry is not a real date, is in the past, or the expiry is not after the publish time.',
    'warning',
    'validation',
  ),
  SERVICE_CATALOG_NOT_FOUND: entry(
    404,
    'Not found',
    'The catalogue item, request type or request does not exist, is hidden, or is not yours.',
    'warning',
    'validation',
  ),
  SERVICE_CATALOG_NAME_TAKEN: entry(
    409,
    'Name already used',
    'Another catalogue item or request type in this place already has that name.',
    'warning',
    'validation',
  ),
  SERVICE_CATALOG_FORM_INVALID: entry(
    400,
    'Form not valid',
    'The request form has a missing or repeated key, an unknown type, bad options or too many fields.',
    'warning',
    'validation',
  ),
  SERVICE_CATALOG_LINK_INVALID: entry(
    400,
    'SLA policy or workflow not valid',
    'The SLA policy or workflow does not exist for this organisation.',
    'warning',
    'validation',
  ),
  SERVICE_REQUEST_ANSWERS_INVALID: entry(
    400,
    'Answers not valid',
    'An answer is missing, of the wrong kind, not one of the options, or not on the form.',
    'warning',
    'validation',
  ),
  SERVICE_CASE_NOT_FOUND: entry(
    404,
    'Case not found',
    'The case does not exist, is not yours, or is not in a queue you handle.',
    'warning',
    'validation',
  ),
  SERVICE_CASE_STATE_CONFLICT: entry(
    409,
    'Not allowed in this state',
    'The case is not in a state that allows this action.',
    'warning',
    'validation',
  ),
  SERVICE_CASE_SELF_HANDLING: entry(
    403,
    'You cannot handle your own case',
    'A case you raised is handled by someone else.',
    'warning',
    'access',
  ),
  SERVICE_CASE_QUEUE_INVALID: entry(
    400,
    'Queue not valid',
    'The queue, member or route does not exist for this organisation, or the person is not in the queue.',
    'warning',
    'validation',
  ),
  SERVICE_CASE_NAME_TAKEN: entry(
    409,
    'Queue name already used',
    'Another queue already has that name.',
    'warning',
    'validation',
  ),
  SERVICE_CASE_RESOLUTION_REQUIRED: entry(
    400,
    'Say how it was resolved',
    'A case is resolved with a note on what was done.',
    'warning',
    'validation',
  ),
  SERVICE_CASE_ATTACHMENT_LIMIT: entry(
    400,
    'Too many files',
    'A case holds at most 20 files.',
    'warning',
    'validation',
  ),
  SERVICE_REQUEST_STATE_CONFLICT: entry(
    409,
    'Not allowed in this state',
    'The request is not in a state that allows this action.',
    'warning',
    'validation',
  ),
  POLICY_CAMPAIGN_NOT_FOUND: entry(
    404,
    'Acknowledgement request not found',
    'The policy acknowledgement request does not exist or is not addressed to you.',
    'warning',
    'validation',
  ),
  POLICY_CAMPAIGN_STATE_CONFLICT: entry(
    409,
    'Not allowed in this state',
    'The policy acknowledgement request is not in a state that allows this action.',
    'warning',
    'validation',
  ),
  POLICY_CAMPAIGN_REMINDER_TOO_SOON: entry(
    429,
    'Reminder sent recently',
    'A reminder for this policy was already sent in the last day.',
    'warning',
    'validation',
  ),
  POLICY_ACKNOWLEDGEMENT_INVALID: entry(
    400,
    'Acknowledgement not valid',
    'The statement was not accepted, or the typed name or drawn signature is missing or not usable.',
    'warning',
    'validation',
  ),
  ANNOUNCEMENT_STATE_CONFLICT: entry(
    409,
    'Not allowed in this state',
    'The announcement is not in a state that allows this action.',
    'warning',
    'validation',
  ),
  KNOWLEDGE_ARTICLE_NOT_FOUND: entry(
    404,
    'Article not found',
    'The article does not exist, is not published, or is not addressed to you.',
    'warning',
    'validation',
  ),
  KNOWLEDGE_AUDIENCE_TARGET_INVALID: entry(
    400,
    'Audience not valid',
    'A department, team or role in the audience is missing or does not exist for this organisation.',
    'warning',
    'validation',
  ),
  KNOWLEDGE_STATE_CONFLICT: entry(
    409,
    'Not allowed in this state',
    'The article is not in a state that allows this action.',
    'warning',
    'validation',
  ),
  KNOWLEDGE_LINK_TARGET_INVALID: entry(
    400,
    'Link target not valid',
    'The catalogue item or request type does not exist for this organisation.',
    'warning',
    'validation',
  ),
  SURVEY_NOT_FOUND: entry(
    404,
    'Survey not found',
    'The survey does not exist, is not open, or you are not invited to it.',
    'warning',
    'validation',
  ),
  SURVEY_STATE_CONFLICT: entry(
    409,
    'Not allowed in this state',
    'The survey is not in a state that allows this action.',
    'warning',
    'validation',
  ),
  SURVEY_ALREADY_RESPONDED: entry(
    409,
    'Already answered',
    'You have already answered this survey. Each person can answer once.',
    'warning',
    'validation',
  ),
  SURVEY_ANSWERS_INVALID: entry(
    400,
    'Answers not valid',
    'An answer is missing, unknown, or does not fit its question.',
    'warning',
    'validation',
  ),
  SURVEY_QUESTIONS_INVALID: entry(
    400,
    'Questions not valid',
    'The question list is empty, too long, or a question is incomplete.',
    'warning',
    'validation',
  ),
  SURVEY_AUDIENCE_TARGET_INVALID: entry(
    400,
    'Audience not valid',
    'A department, team or role in the audience is missing or does not exist for this organisation.',
    'warning',
    'validation',
  ),
  SURVEY_REMINDER_TOO_SOON: entry(
    429,
    'Reminder already sent',
    'A reminder was already sent for this survey in the last day.',
    'warning',
    'validation',
  ),
} as const satisfies Record<string, ErrorCatalogEntry>;

export type ErrorCode = keyof typeof ERROR_CATALOG;

export function getErrorCatalogEntry(code: string): ErrorCatalogEntry {
  return (
    ERROR_CATALOG[code as ErrorCode] ?? ERROR_CATALOG.SYSTEM_UNEXPECTED_ERROR
  );
}

function entry(
  statusCode: number,
  message: string,
  description: string,
  severity: ErrorSeverity,
  category: ErrorCategory,
  userAction?: string,
  retryable = false,
): ErrorCatalogEntry {
  return {
    statusCode,
    message,
    description,
    severity,
    category,
    userAction,
    retryable,
  };
}
