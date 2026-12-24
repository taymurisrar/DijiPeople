/**
 * How a tenant is erased, expressed as data rather than as a cascade.
 *
 * WHY NOT `prisma.tenant.delete()` ON ITS OWN. Most tenant-owned models cascade
 * from Tenant, but 87 foreign keys *between* tenant-owned models are declared
 * `Restrict`, and PostgreSQL enforces RESTRICT immediately — it does not care
 * that the referencing row is about to be removed by the same cascade. A single
 * delete therefore fails part-way through. Deleting in dependency order and
 * then removing the tenant row is what actually works.
 *
 * HOW THE ORDER WAS DERIVED. Topological sort over every model carrying a
 * `tenantId`, using the foreign keys that can block a delete — `Restrict`,
 * `NoAction`, and required relations with no explicit `onDelete` (which Prisma
 * defaults to `Restrict`). `SetNull` edges impose no ordering.
 *
 * `Cascade` EDGES DO IMPOSE ORDERING, contrary to what this comment used to
 * claim. Deleting a row cascades into its children, and each child's own
 * inbound RESTRICT edges fire during that delete. `Payslip -> PayrollRunEmployee`
 * is Restrict and `PayrollRunEmployee` cascades from `PayrollRun`, so deleting a
 * payroll run was refused by a payslip that nothing had deleted yet — while every
 * direct-edge check passed, because nothing references `PayrollRun` directly.
 * Any tenant with one payslip could not be erased at all. The order must
 * therefore account for what a delete cascades *into*.
 *
 * The sort has no cycles; `tenant-erasure.constants.spec.ts` re-derives both
 * rules from `schema.prisma` and fails if a new model is missing or misplaced,
 * so this list cannot silently drift out of date.
 */

/**
 * Detached rather than deleted: `tenantId` is set to null and the row survives.
 *
 * `clearFields` is the part that is easy to miss and fatal when missed. A
 * retained row does not only point at the tenant — it can also point at rows the
 * erasure is about to delete, and those foreign keys are `Restrict` too. A
 * support case that referenced an invoice kept that invoice alive, and the whole
 * transaction rolled back with a constraint name and no explanation.
 *
 * WHY EACH FIELD NAMES A RELATION. Clearing these on the tenant's own rows is
 * not enough, and assuming otherwise is what broke production a second time.
 * `Contract.tenantId` and `SupportCase.tenantId` are both **nullable**: an
 * agreement is created against the customer during onboarding, before any tenant
 * exists, and is linked to the subscription later — so it can hold
 * `subscriptionId` while its own `tenantId` is null or names a sibling
 * environment. A statement scoped by `where: { tenantId }` never sees that row,
 * it keeps the subscription alive, and the erasure fails on
 * `Contract_subscriptionId_fkey` with the tenant untouched.
 *
 * So the pointer is cleared by where it *points* — `where: { subscription: {
 * tenantId } }` — regardless of which tenant, or no tenant, owns the row holding
 * it. Anything referencing a row that is about to cease to exist has to let go
 * of it, whoever it belongs to.
 */
export const TENANT_ERASURE_DETACHED_MODELS: Array<{
  model: string;
  clearFields: Array<{
    /** The foreign key column to null. */
    field: string;
    /**
     * The relation that column points along. Its `tenantId` identifies the rows
     * being erased, which is what makes the clear reach every referencing row
     * rather than only the tenant's own.
     */
    via: string;
  }>;
}> = [
  {
    /* Legal record of what was agreed. Outlives the workspace it described. */
    model: 'contract',
    clearFields: [{ field: 'subscriptionId', via: 'subscription' }],
  },
  {
    /* Support history, including cases raised by people who no longer exist. */
    model: 'supportCase',
    clearFields: [
      { field: 'subscriptionId', via: 'subscription' },
      { field: 'invoiceId', via: 'invoice' },
    ],
  },
  {
    /* The commercial onboarding cycle that produced the tenant. */
    model: 'customerOnboarding',
    clearFields: [],
  },
  {
    /*
     * What was bought, and for how much. Detached for the same reason as a
     * contract: the order is a financial record owned by the CustomerAccount,
     * not tenant business content, and it has to remain answerable after the
     * workspace is gone. The subscription pointer is cleared because the
     * Subscription
     * cascades away with the tenant and the Restrict edge would otherwise
     * block the whole erasure.
     */
    model: 'subscriptionOrder',
    clearFields: [{ field: 'subscriptionId', via: 'subscription' }],
  },
  {
    /*
     * Money that moved, and why. Detached for the same reason as the order:
     * a refund is a financial record owned by the CustomerAccount, and
     * "did we refund this company" must stay answerable after their workspace
     * is gone.
     */
    model: 'refundRequest',
    clearFields: [],
  },
];

/**
 * Link rows that point into the delete set with a NOT NULL foreign key.
 *
 * These cannot be detached — there is no null to write — so the link itself is
 * removed. `relation` is the path from the link row to its tenant-owned parent,
 * which is how the delete stays tenant-scoped without the link row carrying a
 * `tenantId` of its own.
 *
 * `SupportCaseIncident` joins a support case to the error log that caused it.
 * The support case is kept; the error log is tenant content and goes; the join
 * between them cannot outlive one of its two ends.
 */
export const TENANT_ERASURE_LINK_CLEANUPS: Array<{
  model: string;
  relation: string;
  note: string;
}> = [
  {
    model: 'supportCaseIncident',
    relation: 'errorLog',
    note: 'Links a retained support case to a tenant error log that is being erased.',
  },
  {
    /*
     * A renewal payment an operator recorded against one of the tenant's
     * invoices. It cannot be detached like an order: a claim must target an
     * order or an invoice (a CHECK constraint), so clearing the invoice would
     * leave it pointing at nothing. The invoice and the payment it describes go
     * with the tenant, so the record of that one transfer goes with them. The
     * first-purchase claims hang off the SubscriptionOrder, which is retained.
     */
    model: 'bankTransferClaim',
    relation: 'invoice',
    note: 'A renewal bank-transfer record points at a tenant invoice that is being erased.',
  },
];

/**
 * Deliberately untouched. These carry a `tenantId` column but sit on the
 * platform side of the boundary: the erasure receipt exists precisely to
 * outlive the tenant, and platform events are DijiPeople's own operational
 * telemetry, not tenant business content.
 */
export const TENANT_ERASURE_PRESERVED_MODELS = [
  'tenantErasureReceipt',
  'platformEvent',
  // Reconciliation output is DijiPeople monitoring its own consistency. It
  // names a tenant but is not tenant business content, and deleting it would
  // erase the record of drift that was found before the workspace went.
  'reconciliationFinding',
] as const;

/**
 * Self-referencing foreign keys that block a single-statement delete of their
 * own table (a parent row and its child row go in the same `deleteMany`).
 * Nulled first; all of them are nullable by construction, since a required
 * self-reference could never have a first row.
 */
export const TENANT_ERASURE_SELF_REFERENCES: Array<{
  model: string;
  fields: string[];
}> = [
  { model: 'businessUnit', fields: ['parentBusinessUnitId'] },
  {
    model: 'employeeLevel',
    fields: ['nextEmployeeLevelId', 'parentEmployeeLevelId'],
  },
  { model: 'organization', fields: ['parentOrganizationId'] },
  { model: 'payrollJournalEntry', fields: ['originalJournalId'] },
  { model: 'workDiscussionMessage', fields: ['parentId'] },
];

/** Dependents first, parents last. See the derivation note above. */
export const TENANT_ERASURE_DELETE_ORDER: string[] = [
  // Reporting (TASK-0028). These go first: nothing tenant-owned points at
  // them, and they point only at ReportDefinition and ReportSchedule, which
  // follow. Leaving them behind would keep a deleted tenant's report
  // definitions, its saved views, and the run history recording what was
  // exported and to whom.
  'reportRun',
  'reportSchedule',
  'reportFavorite',
  'reportRecentView',
  'reportSavedView',
  'reportDefinition',
  'workforceSnapshotDaily',
  // Nothing tenant-owned points at either of these, so they can go first.
  //
  // `outboxEvent` — an erased tenant must not leave undelivered transitions
  // behind. A PENDING provisioning or seat event for a tenant that no longer
  // exists would be claimed by the worker after the erasure committed and fail
  // forever against a missing row.
  //
  // `legalDocumentAcknowledgement` — only the tenant-scoped ones are deleted
  // here, which are acknowledgements by people inside the tenant. The evidence
  // that the *company* accepted terms hangs off `customerAccountId`/`leadId`
  // with no `tenantId`, is not tenant-owned, and is untouched by this order.
  'outboxEvent',
  'seatUsageSample',
  'seatUsagePeriod',
  'seatOverageEvent',
  // Operational history of capacity and plan moves. Deleted with the tenant,
  // unlike SubscriptionOrder: an order is a financial record owned by the
  // customer, whereas these describe a workspace that is ceasing to exist.
  // Both hold Restrict pointers at Plan, which is itself tenant-owned, so they
  // must be gone before it.
  'seatChangeRequest',
  'planChangeRequest',
  // Cancellation and retention state describes a workspace that is ceasing to
  // exist, so it goes with it. The durable evidence of the erasure itself is
  // TenantErasureReceipt, which is preserved and carries no foreign key.
  // retentionHold before tenantRetention: the hold points at it.
  'retentionHold',
  'tenantRetention',
  'subscriptionCancellation',
  'tenantDeletionRequest',
  'legalDocumentAcknowledgement',
  // Consent given by people INSIDE the tenant, deleted with it for exactly the
  // reason the acknowledgement above is. Consent from a lead or a customer
  // carries no tenantId, is not tenant-owned, and survives untouched — which is
  // what keeps "did this company opt in" answerable after the workspace goes.
  'consentRecord',
  'activityEvent',
  'agentLocationRequest',
  'agentRefreshToken',
  'agentTrackingSettings',
  // DLP capture (TASK-0020). Tenant-owned forensic data — erased with the
  // tenant. None points at another tenant-owned model with a blocking FK (they
  // relate to Tenant with Cascade; employee/user/session/device are scalars), so
  // ordering among them is free.
  'clipboardCaptureEvent',
  'screenCaptureEvent',
  'dlpAlert',
  'dlpRule',
  'serviceCaseAttachment',
  'serviceCaseEvent',
  'serviceCase',
  'serviceCaseRoute',
  'serviceCaseQueueMember',
  'serviceCaseQueue',
  'serviceRequest',
  'serviceRequestType',
  'serviceCatalogItem',
  'policyAcknowledgement',
  'policyCampaignAudience',
  'policyAcknowledgementCampaign',
  'surveyResponse',
  'surveyParticipation',
  'surveyQuestion',
  'surveyAudience',
  'survey',
  'surveySettings',
  'knowledgeArticleLink',
  'knowledgeArticleAudience',
  'knowledgeArticleVersion',
  'knowledgeArticle',
  'announcementRead',
  'announcementAudience',
  'announcement',
  'application',
  'applicationHistory',
  'applicationStageHistory',
  'approvalAction',
  'approvalAssignment',
  'approvalMatrix',
  'approvalRequest',
  'approvalStep',
  'attendanceCorrectionRequest',
  'attendanceDay',
  'attendanceDevice',
  'attendanceDeviceScope',
  'attendanceEntry',
  'attendanceException',
  'attendanceImportBatch',
  'attendanceIntegration',
  'attendanceIntegrationConfig',
  'attendanceLocationEvidence',
  'attendancePolicy',
  'attendanceReconciliationJob',
  'attendanceSession',
  'attendanceSyncPolicy',
  'auditLog',
  'bank',
  'benefitConsumption',
  'businessTrip',
  'businessTripAllowance',
  'businessTripApproval',
  'candidate',
  'candidateEducation',
  'candidateEvaluation',
  'candidateExperience',
  'candidateHistory',
  'candidateIdentity',
  'claimApproval',
  'claimLineItem',
  'claimRequest',
  'currency',
  'customDataRecord',
  'customRecordExtension',
  'customizationColumn',
  'customizationEnvironmentVariable',
  'customizationEnvironmentVariableValue',
  'customizationForm',
  'customizationPackageDependency',
  'customizationPackageOperation',
  'customizationPackageVersion',
  'customizationPublishSnapshot',
  'customizationPublisher',
  'customizationSolution',
  'customizationSolutionComponent',
  'customizationTable',
  'customizationView',
  'dailyProductivitySummary',
  'dataJob',
  'dataJobBatch',
  'dataJobRow',
  'dataMappingProfile',
  'demoSeedBatch',
  'designation',
  'deviceProvisioningJob',
  'certificationReminder',
  'kpiSourceBinding',
  'kpiTarget',
  'kpiAssignment',
  'kpiEligibilityRule',
  'kpiDefinitionVersion',
  'kpiDefinition',
  'roleCompetencyProfile',
  'competencyLevel',
  'competency',
  'opportunityApplication',
  'internalOpportunity',
  'developmentPlanItem',
  'developmentPlan',
  'employeeCertification',
  'trainingQuizAttempt',
  'trainingReminder',
  'trainingProgress',
  'trainingAssignment',
  'trainingContentItem',
  'document',
  'documentCategory',
  'documentLink',
  'documentParsingJob',
  'documentReference',
  'documentType',
  'documentVersion',
  'emailDeliveryLog',
  'emailProviderSetting',
  'emailTemplateRevision',
  'emailTemplate',
  'emergencyContact',
  'employeeBenefitAssignment',
  'employeeCompensation',
  'employeeCompensationComponent',
  'employeeCompensationHistory',
  'employeeDevice',
  'employeeDocumentReference',
  'employeeEducation',
  'employeeExternalIdentity',
  'employeeHistory',
  'employeeOnboarding',
  'employeePreviousEmployment',
  'employeeScheduleAssignment',
  'employeeTaxProfile',
  'employeeWorkSite',
  'employerBankAccount',
  'errorLog',
  'exchangeRateSnapshot',
  'externalDeviceUser',
  'fieldSecurityPolicy',
  'fieldSecurityPolicyRole',
  'fieldSecurityPolicyTeam',
  'fieldSecurityRule',
  'fiscalYear',
  'holiday',
  'holidayCalendar',
  'holidayCalendarAssignment',
  'integrationGateway',
  'integrationGatewayCredential',
  'integrationGatewayPairingCode',
  'integrationRun',
  'invoice',
  'hiringRequisitionEvent',
  'hiringRequisition',
  'headcountBudget',
  'jobOpening',
  'leaveApprovalStep',
  'leaveBalance',
  'leaveConsumptionRecord',
  'leavePolicy',
  'leavePolicyAssignment',
  'leavePolicyRule',
  'leaveRequest',
  'loanInstallment',
  'loanPolicy',
  'loanRequest',
  'location',
  'moduleView',
  'notification',
  'notificationInteractionLog',
  'notificationPreference',
  'notificationRecipient',
  'notificationRule',
  'notificationTemplate',
  'onboardingTask',
  'onboardingTemplate',
  'organizationSetting',
  'overtimePolicy',
  'payComponentEligibilityRule',
  'payment',
  'payrollAdjustment',
  'payrollBankExport',
  'payrollCostAllocationLine',
  'payrollException',
  'payrollExchangeRateLock',
  'payrollInputSnapshot',
  'payrollJournalEntry',
  'payrollJournalEntryLine',
  'payrollPaymentLine',
  /*
   * OUT OF ALPHABETICAL ORDER ON PURPOSE — do not "tidy" these three back.
   *
   * `Payslip.payrollRunEmployeeId -> PayrollRunEmployee` is Restrict, and
   * `PayrollRunEmployee` is reached by CASCADE from both `PayrollRun` and
   * `PayrollPeriod`. Deleting a payroll period therefore cascades into
   * `PayrollRunEmployee`, and PostgreSQL checks that RESTRICT immediately —
   * it does not care that the payslips are about to be deleted a few
   * statements later. Any tenant with a single payslip could not be erased at
   * all; the whole transaction rolled back at `payrollPeriod`.
   *
   * Ordering by blocking edges alone cannot see this, because nothing
   * references `PayrollPeriod` directly. The order has to account for what a
   * delete cascades *into*, which is what
   * `tenant-erasure.constants.spec.ts` now re-derives.
   */
  'payslipEventLog',
  'payslipLineItem',
  'payslip',
  'payrollPeriod',
  'payrollPostingRule',
  'payrollRecord',
  'payrollRegion',
  'payrollRun',
  'payrollRunLineItem',
  'permission',
  'planFeature',
  'policyAssignment',
  'policySnapshot',
  'processingCycle',
  'project',
  'projectAssignment',
  'projectRole',
  'rawAttendanceEvent',
  'recruitmentPipeline',
  'recruitmentPipelineStage',
  // ADR-0019 (TASK-0032): cascades from User and Tenant; nothing references it.
  'userMfaRecoveryCode',
  'refreshToken',
  'relationType',
  'role',
  'roleMiscPermission',
  'rolePermission',
  'rolePrivilege',
  'salaryComponent',
  'salaryPackageRuleComponent',
  'shiftTemplate',
  'slaEscalationLevel',
  'slaEventLog',
  'slaMilestone',
  'slaPolicy',
  'slaRule',
  'slaTracking',
  'subscription',
  'taxRuleBracket',
  'taxRulePayComponent',
  'team',
  'teamMember',
  'teamRole',
  'tenantAppAssignment',
  'tenantBranding',
  'tenantConfigurationRecord',
  'tenantDomain',
  'tenantFeature',
  'tenantNavigationOverride',
  'tenantProvisioningRun',
  'tenantProvisioningStep',
  'tenantSetting',
  'timePayrollInput',
  'timePayrollPolicy',
  'timesheetAccessRestriction',
  'timesheetDay',
  'timesheetEntry',
  'timesheetExportRequest',
  'timesheetImportBatch',
  'timesheetJobExecution',
  'timesheetMigrationResult',
  'timesheetPayrollHandoff',
  'timesheetPolicy',
  'timesheetReopeningRequest',
  'timesheetWeek',
  'travelAllowancePolicy',
  'userInvitation',
  'userPermission',
  'userRole',
  'workScheduleDay',
  'workSession',
  'workflow',
  'workflowRunStep',
  'workflowRun',
  'workflowVersion',
  'workDiscussionMessage',
  'digestRun',
  'digestSubscription',
  'laborRate',
  'skillRequirement',
  'certificationType',
  'trainingAssignmentRule',
  'qualificationRequirement',
  'trainingQuizOption',
  'trainingQuizQuestion',
  'trainingQuiz',
  'trainingVersionSkill',
  'trainingCourse',
  'trainingCourseVersion',
  'skillMappingBatch',
  'employeeSkill',
  'skillDefinition',
  'skillProficiencyScale',
  'projectRetainer',
  'rosterEntry',
  'shiftSwapRequest',
  'openShift',
  'projectClosure',
  'projectTemplate',
  'decisionAction',
  'workDecision',
  'meetingAttendee',
  'meetingRecord',
  'dutyHandover',
  'dutyOccurrenceCheck',
  'dutyOccurrence',
  'dutyChecklistItem',
  'dutyTemplate',
  'workServiceFeedback',
  'workIncidentAction',
  'workIncident',
  'workQualityReview',
  'workQualitySamplingPlan',
  'workQualityRubricVersion',
  'workQualityRubric',
  'workQualityDefectCategory',
  'workBlockerReroute',
  'workItemBlocker',
  'workAssetReport',
  'workAssetReminder',
  'workAssetMaintenanceSchedule',
  'workAssetMaintenance',
  'workAssetAssignment',
  'workDowntimeEvent',
  'workAsset',
  'dailyUpdateItem',
  'dailyUpdate',
  'dailyUpdatePolicy',
  'dailyUpdateScopePolicy',
  'dailyUpdateEscalation',
  'contributionEntry',
  'workItemOwnerChange',
  'workItemDependency',
  'workItemContributor',
  'workItem',
  'workQueue',
  'employeeWorkProfileAssignment',
  'workProfileVersion',
  'workProfile',
  'workUnit',
  'benefitPolicy',
  'claimSubType',
  'claimType',
  'customer',
  'accessProvisioningCallback',
  'accessProvisioningAttempt',
  'accessProvisioningCredential',
  'accessRequestEvent',
  'accessRequest',
  'accessResource',
  'clearanceException',
  'clearanceItem',
  'clearanceCase',
  'employee',
  'employeeBankAccount',
  'leaveType',
  'payrollCycle',
  'payrollGlAccount',
  'payrollRunEmployee',
  'plan',
  'policy',
  'salaryPackageRule',
  'taxRule',
  'timesheet',
  'travelAllowanceRule',
  'user',
  'workSchedule',
  'department',
  'employeeLevel',
  'employmentType',
  'payComponent',
  'payrollCalendar',
  'businessUnit',
  'organization',
];
