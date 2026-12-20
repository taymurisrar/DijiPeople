export const TENANT_SETTING_CATEGORIES = [
  'organization',
  'employees',
  'access',
  'leave',
  'attendance',
  'timesheets',
  'payroll',
  'recruitment',
  'documents',
  'branding',
  'notifications',
  'security',
  'system',
] as const;

export type TenantSettingCategory = (typeof TENANT_SETTING_CATEGORIES)[number];

export type TenantSettingDefaults = Record<
  TenantSettingCategory,
  Record<string, boolean | number | string | null>
>;

export const DEFAULT_TENANT_SETTINGS: TenantSettingDefaults = {
  organization: {
    tenantDisplayName: '',
    companyDisplayName: '',
    legalBusinessName: '',
    industry: '',
    businessEmail: '',
    businessPhone: '',
    websiteUrl: '',
    timezone: 'UTC',
    currency: 'USD',
    country: '',
    dateFormat: 'MM/dd/yyyy',
    timeFormat: '12h',
    weekStartsOn: 'MONDAY',
    companySize: '',
    businessDateSource: 'TENANT_TIMEZONE',
    businessDateTimezone: 'UTC',
    businessDayStartTime: '00:00',
    allowManualBusinessDateOverride: false,
    manualBusinessDate: '',
    lockPastBusinessDates: true,
  },
  employees: {
    employeeIdPrefix: 'EMP',
    employeeIdSequenceLength: 4,
    autoGenerateEmployeeId: true,
    defaultEmployeeStatus: 'ACTIVE',
    requirePersonalEmail: false,
    requireEmergencyContact: true,
    requireJoiningDate: true,
    requireCountry: false,
    requireBusinessUnit: false,
    requireDepartment: false,
    requireDesignation: false,
    requireEmployeeLevel: false,
    requireReportingManager: false,
    requireWorkLocation: false,
    requireWorkCalendar: false,
    requireWorkSchedule: false,
    defaultEmploymentType: 'FULL_TIME',
    defaultWorkMode: 'OFFICE',
    autoCreateDraftOnHire: true,
    keepEmployeeAsDraftUntilOnboardingComplete: true,
    preventActivationUntilMandatoryFieldsCompleted: true,
    maxReportingLevels: 5,
    maximumDirectReports: 20,
    allowSkipLevelApprovals: false,
    allowMatrixReporting: false,
    allowEmployeeWithoutManager: true,
    validateReportingHierarchy: true,
    preventCircularReporting: true,
    preventDuplicateByPersonalEmail: true,
    preventDuplicateWorkEmail: true,
    preventDuplicateByPhoneNumber: false,
    preventDuplicateByNationalId: false,
    preventDuplicatePassport: false,
    preventDuplicateEmployeeId: true,
    warnOnPossibleDuplicate: true,
    onboardingChecklistTemplate: 'standard',
  },
  /*
   * BUG-1974 — `access` and `leave` were dead in their entirety: eleven keys,
   * no reader anywhere in the tree, and no UI surface either, so they bit an
   * integrator rather than an administrator. Because both are members of
   * `TENANT_SETTING_CATEGORIES`, `getAllowedKeysByCategory()` allowlisted all
   * eleven for `PATCH /tenant-settings`: a partner could PATCH
   * `leave.defaultCarryForwardEnabled: true`, get a 200 with the value echoed
   * back, and ship against a setting nothing had ever read. Carry-forward is a
   * `LeavePolicyRule` field.
   *
   * The categories are kept and left empty rather than removed from
   * `TENANT_SETTING_CATEGORIES`, because that union is a type across three
   * frontends. Empty means the write path now rejects every key in them, which
   * is the correction: the API no longer accepts settings it does not honour.
   *
   * Real leave behaviour runs on `LeaveType` / `LeavePolicy` / `LeavePolicyRule`
   * / `LeavePolicyAssignment`, reached through the "Leave & Approvals"
   * navigation group — a navigation key, not this settings category.
   */
  access: {},
  leave: {},
  attendance: {
    defaultGraceMinutes: 10,
    allowManualAdjustments: true,
    autoCheckOutEnabled: false,
    trackMissedCheckOut: true,
    allowedModes: 'OFFICE,REMOTE,HYBRID',
    enforceOfficeLocationForOfficeMode: true,
    requireRemoteLocationCapture: true,
    locationCaptureRequired: true,
    locationRequiredForModes: 'OFFICE,REMOTE,HYBRID',
    allowIpFallback: false,
    allowManualLocationException: false,
    locationTimeoutSeconds: 15,
    locationRetryAttempts: 2,
    highAccuracyLocation: true,
    maxAllowedAccuracyMeters: null,
    captureLocationOnCheckIn: true,
    captureLocationOnCheckOut: true,
    storeIpAddress: false,
    storeUserAgent: false,
    standardWorkHoursPerDay: 8,
    allowEarlyCheckIn: true,
    earliestCheckInMinutesBeforeShift: 30,
    allowLateCheckOut: true,
    maximumWorkingHoursPerDay: 16,
    minimumWorkingHoursPerDay: 1,
    enforceWorkSiteGeofence: false,
    maximumAllowedDistanceMeters: 100,
    outsideGeofenceAction: 'WARN',
    requireWorkSiteOnOfficeAttendance: false,
    noAssignedScheduleBehavior: 'ALLOW_MANUAL_ATTENDANCE',
    requireReasonForOffdayHolidayCheckIn: true,
    allowManualAttendanceAdjustments: true,
    employeesCanRequestCorrection: true,
    managerCanApproveCorrection: true,
    hrCanOverrideAttendance: true,
    correctionRequiresReason: true,
    correctionRequiresAttachment: false,
    maximumCorrectionAgeDays: 30,
    detectMockLocation: true,
    rejectMockLocation: false,

    // --- Attendance Integration Platform -----------------------------------
    // Added to the existing attendance category rather than a new one, so these
    // resolve through the same tenant -> organization override chain as every
    // other setting instead of a parallel configuration system.
    //
    // Two settings the platform needs already exist above and are reused rather
    // than duplicated:
    //   Maximum Accepted GPS Accuracy -> maxAllowedAccuracyMeters
    //   Default Geofence Radius       -> maximumAllowedDistanceMeters
    integrationEnabled: false,
    defaultSyncMode: 'POLL',
    defaultDevicePollIntervalMinutes: 30,
    /// Floor for connectors that re-read the whole history on every poll. A
    /// connector may declare a higher minimum; the stricter of the two wins.
    minimumLegacyPollIntervalMinutes: 15,
    /// Terminals keep their own clock and DijiPeople never sets it. Drift is
    /// reported as a health signal so an operator can correct the device before
    /// punch timestamps become untrustworthy.
    deviceClockDriftWarningSeconds: 60,
    deviceClockDriftCriticalSeconds: 300,
    /// Gateway runtime cadence. Sent to the gateway with its configuration so a
    /// tenant can slow a chatty install down without redeploying the service.
    gatewayHeartbeatIntervalSeconds: 60,
    gatewayConfigRefreshSeconds: 300,
    /// Punches per upload request. The ingestion endpoint accepts up to 5000;
    /// the gateway default stays well under it so one failure retries cheaply.
    gatewayUploadBatchSize: 500,
    webAttendancePolicy: 'ALLOWED',
    officeWebAttendancePolicy: 'ALLOWED',
    webFallbackPolicy: 'ALLOW_WHEN_DEVICE_UNAVAILABLE',
    deviceProvisioningEnabled: false,
    automaticEmployeeProvisioning: false,
    automaticEmployeeDeactivation: false,
    provisioningMaxRetries: 3,
    provisioningRetryIntervalMinutes: 15,
    /// How to treat a device punch and a web punch covering the same period.
    attendanceConflictPolicy: 'PREFER_DEVICE',
    /// Hybrid is a derived daily outcome, never a raw event classification.
    hybridAttendancePolicy: 'DERIVE_FROM_SESSIONS',

    // --- Attendance Engine (reconciliation) --------------------------------
    // Each of these is consumed by the reconciliation engine. Nothing
    // speculative: a setting with no reader is a setting nobody can trust.
    //
    /// The engine only reconciles days on or after this date. Existing tenants
    /// carry years of AttendanceEntry rows with no raw events behind them, and
    /// rebuilding those would replace real history with an empty calculation.
    attendanceEngineEffectiveFrom: '',
    /// Two punches on the same reader this close together are one intent. Every
    /// raw event is still stored; only session building ignores the repeat.
    semanticDuplicateWindowSeconds: 30,
    /// What happens when a new work period starts before the previous one closed.
    /// The default keeps both facts and asks a human, because "they forgot to
    /// check out" and "the reader fired twice" need different corrections.
    workModeTransitionPolicy: 'CREATE_EXCEPTION',
    /// Close an unterminated session at the scheduled shift end. Off by default:
    /// an invented check-out is indistinguishable downstream from a real one,
    /// and it is paid.
    autoCloseMissingCheckoutAtShiftEnd: false,
    /// A work period that starts at one authorised site and ends at another.
    crossSiteAttendancePolicy: 'WARNING',
    /// How to read devices that do not reliably report direction. ALTERNATING
    /// needs no vendor code mapping, which is why it is the default.
    defaultPunchDirectionStrategy: 'ALTERNATING',
    /// Whether the gap between two work periods is an unpaid break. Off by
    /// default: a gap may be lunch, or travel between sites on work time.
    treatSessionGapsAsBreaks: false,
    /// Extra time below this is not proposed as overtime at all.
    overtimeMinimumMinutes: 30,
    /// Flags attendance recorded in two places too far apart to have travelled
    /// between. A risk signal for review only: it never rejects attendance,
    /// alters sessions or reduces worked time.
    impossibleTravelDetectionEnabled: true,
    /// Below this separation nothing is flagged, so GPS noise between two nearby
    /// readings cannot manufacture an alert.
    impossibleTravelMinimumDistanceKm: 100,
    /// Above this implied average speed the movement is treated as implausible.
    /// Set beyond a commercial airliner so ordinary travel never trips it.
    impossibleTravelMaximumSpeedKph: 500,
  },
  timesheets: {
    enableTimesheetModule: true,
    timesheetRequired: true,
    timesheetPeriodType: 'monthly',
    entryMode: 'HOURS',
    weekendDays: 'SATURDAY,SUNDAY',
    defaultWorkHours: 8,
    defaultHoursForOnWork: 8,
    allowWeekendWork: true,
    allowHolidayWork: true,
    requireMonthlySubmission: true,
    requireMONTHLYSubmission: true,
    autoFillWorkingDays: false,
    requireAllDaysCompletedBeforeSubmit: true,
    requireSubmissionNote: false,
    allowBulkImport: true,
    allowEmployeeSelfImport: false,
    allowManagerImportForTeam: true,
    requireApprovalBeforePayroll: true,
    generatePayrollInputsAutomatically: false,
    includeOvertimeInPayrollExport: true,
    includeLeaveInPayrollExport: true,
    includeHolidaysInPayrollExport: true,
    includeUnpaidTimeInPayrollExport: true,
    exportTemplateFormat: 'XLSX',
    lockTimesheetAfterApproval: true,
    allowRejectedTimesheetResubmission: true,
    submissionDeadlineDaysAfterPeriodEnd: 5,
    managerApprovalDeadlineDays: 5,
    allowFutureEntries: false,
    maximumBackdatedDays: 30,
    /*
     * BUG-1974 — `defaultPolicyId`, `requirePolicyAssignment`,
     * `allowEmployeeExemption` and `policyEffectiveDateMode` were removed. They
     * had no reader and no control, and they duplicated `TimesheetPolicy`,
     * which owns scope, precedence and effective dating for real
     * (`timesheet-policy-resolver.service.ts`). A second, inert copy of that
     * model in the settings catalog is the "no duplicate sources of truth"
     * failure, not a missing feature.
     */
    generateNextMonthAutomatically: true,
    generationLeadDays: 7,
    visiblePastMonths: 12,
    visibleFutureMonths: 1,
    weekStartDay: 'MONDAY',
    enableCurrentWeekOnly: true,
    allowPreviousIncompleteWeek: true,
    allowPreviousOverdueWeek: true,
    allowPreviousRejectedWeek: true,
    allowFutureWeekEntry: false,
    futureWeeksAllowed: 0,
    weeklySubmissionRequired: true,
    weeklySubmissionDeadlineDay: 'MONDAY',
    weeklySubmissionDeadlineTime: '12:00',
    submissionGracePeriodHours: 0,
    allowLateSubmission: true,
    allowPayrollLateSubmissionOverride: true,
    requireLateSubmissionReason: true,
    autoCompleteLeaveOnlyWeek: true,
    autoSubmitLeaveOnlyWeek: false,
    lockWeekOnSubmission: true,
    lockWeekOnApproval: true,
    allowWithdrawalBeforeApproval: true,
    requireWorkSchedule: false,
    missingScheduleBehavior: 'TENANT_DEFAULT',
    includeEmploymentDates: true,
    lockSystemClassifiedDays: true,
    minimumEntryMinutes: 15,
    entryMinuteIncrement: 15,
    maximumHoursPerDay: 24,
    preventOverlappingEntries: true,
    requireEntryNotes: false,
    requireNotesOverHours: 12,
    allowCopyPreviousWeek: true,
    allowTimerEntries: false,
    attendanceIntegrationMode: 'ATTENDANCE_PREFILL',
    preventHoursAboveAttendance: false,
    varianceToleranceMinutes: 15,
    varianceTolerancePercent: 5,
    requireVarianceReason: true,
    includeAttendanceCorrections: true,
    attendanceConflictBehavior: 'WARN',
    includeApprovedLeave: true,
    includePartialLeave: true,
    lockApprovedLeave: true,
    recalculateRetroactiveLeave: true,
    pendingLeaveBehavior: 'WARN',
    includeScopedHolidays: true,
    requireHolidayWorkReason: true,
    requireHolidayWorkApproval: true,
    holidayHoursCategory: 'OVERTIME',
    requireProject: true,
    allowNonProjectTime: false,
    allowUnassignedProjectEntry: false,
    allocationValidation: 'WARN',
    requireProjectManagerApproval: false,
    allowNonBillableActivity: true,
    requireTask: false,
    requireCostCenter: false,
    requireWorkItemReference: false,
    approvalScope: 'WEEK',
    defaultApproverSource: 'APPROVAL_MATRIX',
    requireProjectApproval: false,
    requireHrApproval: false,
    requirePayrollApproval: false,
    approvalSlaHours: 48,
    allowDelegation: true,
    enableApprovalEscalation: true,
    payrollUsage: 'NOT_USED',
    approvedTimesheetsOnly: true,
    includeRegularHoursInPayroll: true,
    includeWeekendHoursInPayroll: true,
    includeBillableHoursInPayroll: true,
    includeNonBillableHoursInPayroll: true,
    payrollCutoffDay: 25,
    preventReopenAfterPayroll: true,
    allowPayrollAdjustment: true,
    lockWeekAfterPayrollExport: true,
    requireReopeningApproval: true,
    maximumReopeningPeriodDays: 30,
    allowEmployeeReopeningRequest: true,
    allowManagerReopeningRequest: true,
    allowHrReopening: true,
    allowPayrollReopening: false,
    requirePayrollAdjustmentAfterReopening: true,
    restrictReopeningToSpecifiedEntries: false,
    autoExpireReopeningDays: 7,
    reapprovalBehavior: 'FULL_WORKFLOW',
    enableMissingTimesheetWarnings: true,
    warningAfterDays: 1,
    enableAccessRestrictions: false,
    restrictionMode: 'WARNING_ONLY',
    restrictionAfterDays: 7,
    restrictionExpiryDays: 7,
    excludedRoleKeys: '',
    excludedEmployeeIds: '',
    restrictionAllowedModules: 'timesheets,notifications,profile,help,support',
    allowTimesheetsDuringRestriction: true,
    allowNotificationsDuringRestriction: true,
    allowProfileDuringRestriction: true,
    allowHelpDuringRestriction: true,
    emergencyOverrideEnabled: true,
    managerRestrictionExemption: false,
    hrRestrictionExemption: true,
    temporaryOverrideExpiryHours: 24,
    restrictionMessage:
      'Your timesheet is overdue. Complete and submit it to restore normal access.',
    excludeApprovedLeave: true,
    excludePendingApproval: true,
    allowNotifications: true,
    submissionReminderEnabled: true,
    approvalReminderEnabled: true,
    overdueNotificationEnabled: true,
    rejectionNotificationEnabled: true,
    reopeningNotificationEnabled: true,
    payrollNotificationEnabled: true,
    reminderSchedule: 'P1D',
    escalationSchedule: 'P2D',
    largeExportRowThreshold: 5000,
    exportRetentionDays: 7,
    sanitizeSpreadsheetValues: true,
    auditEntryChanges: true,
    auditPolicyResolution: true,
    auditExports: true,
    auditBackgroundJobs: true,
    retentionYears: 7,
    requireChangeReasonAfterApproval: true,
  },
  payroll: {
    payFrequency: 'MONTHLY',
    payrollStatus: 'ACTIVE',
    defaultPayrollGroup: 'main',
    defaultPaymentMode: 'BANK_TRANSFER',
    compensationReviewCycle: 'ANNUAL',
    defaultCurrency: 'USD',
    defaultPayrollRegionId: '',
    defaultPayrollCalendarId: '',
    defaultCompensationPackageId: '',
    defaultTaxPolicyId: '',
    defaultPostingProfileId: '',
    defaultEmployerBankAccountId: '',
    defaultPaymentAccountId: '',
    defaultPayrollCurrencySource: 'TENANT_DEFAULT',
    allowMultiCurrencyPayroll: false,
    exchangeRateSource: 'MANUAL',
    exchangeRateLockPoint: 'PAYROLL_RUN_CREATION',
    payrollGenerationSource: 'ATTENDANCE',
    requireApprovedTimesheetsForPayroll: true,
    requireApprovedAttendanceForPayroll: true,
    requireApprovedLeavesForPayroll: true,
    requireEmployeePayrollBankAccount: false,
    requireEmployeeProjectAllocation: false,
    activeEmployeeContractAction: 'BLOCK',
    activeCompensationAssignmentAction: 'BLOCK',
    activeTaxProfileAction: 'WARN',
    payrollBankAccountAction: 'WARN',
    approvedAttendanceAction: 'BLOCK',
    approvedTimesheetsAction: 'BLOCK',
    approvedLeaveAction: 'BLOCK',
    approvedOvertimeAction: 'BLOCK',
    projectAllocationAction: 'WARN',
    resolvedPostingRulesAction: 'BLOCK',
    validPayrollCalendarAction: 'BLOCK',
    validPayrollPeriodAction: 'BLOCK',
    duplicatePeriodAction: 'BLOCK',
    negativeNetPayAction: 'BLOCK',
    payrollApprovalAction: 'BLOCK',
    missingExchangeRateAction: 'BLOCK',
    baseReportingCurrency: 'USD',
    roundingMethod: 'HALF_UP',
    currencyPrecision: 2,
    calculationSequenceProfile: 'STANDARD',
    prorationMethod: 'CALENDAR_DAYS',
    partialMonthMethod: 'DAILY_RATE',
    workingDaysSource: 'PAYROLL_CALENDAR',
    taxCalculationMode: 'PERIODIC',
    ytdRecalculationEnabled: true,
    retroactiveCalculationEnabled: true,
    manualAdjustmentAllowed: true,
    calculationPrecision: 2,
    roundingDifferenceComponentId: '',
    negativeNetPayHandling: 'BLOCK',
    underAllocationAction: 'WARN',
    overAllocationAction: 'WARN',
    defaultBenchCostCenterId: '',
    allocationSource: 'EMPLOYEE_PROJECT_ALLOCATIONS',
    projectCostPostingBehavior: 'ALLOCATE_NET_PAY',
    includeLeavesInPayrollSummary: true,
    includeHolidaysInPayrollSummary: true,
    includeWeekendWorkInPayrollSummary: true,
    defaultPayrollCycleDay: 25,
    allowDraftPayrollAdjustments: true,
    payrollExportFormat: 'CSV',
    bankPaymentFileFormat: 'GENERIC_BANK_TRANSFER',
    paymentReferenceFormat: 'PAY-{RUN}-{EMPLOYEE}',
    /*
     * BUG-1974 — `payslipTemplate: 'STANDARD'` was removed. It had no reader and
     * no control, and sat directly beside `payslipTemplateId`, which is the one
     * that identifies a real template record.
     */
    payslipTemplateId: '',
    taxStatementTemplateId: '',
    publishPayslipAfterApproval: false,
    payslipPasswordProtection: false,
    requireEmployeePayslipAcknowledgment: false,
    requirePayrollApproval: true,
    lockAfterApproval: true,
    allowPayrollRegeneration: false,
    allowPayrollReopening: false,
    reopeningPermission: 'payroll-runs.reopen',
    reversalRequirement: 'REASON_REQUIRED',
    enableGlPosting: true,
    postingDateSource: 'PAYROLL_PERIOD',
    journalGrouping: 'CONSOLIDATED_PAYROLL',
    journalExportFormat: 'CSV',
    autoPostAfterApproval: false,
    requireBalancedJournal: true,
    allowReversalPosting: true,
    payslipFormat: 'PDF',
    emailPayslipOnPublish: false,
  },
  recruitment: {
    defaultRecruitmentPipelineId: '',
    defaultCandidateNumberRuleId: '',
    defaultCandidateSourceId: '',
    candidateRetentionPolicyId: '',
    duplicateCandidateDetection: true,
    duplicateMatchingStrategy: 'EMAIL_MOBILE',
    automaticallyParseSkillsAndExperience: true,
    automaticallyCreateCandidateAfterCvUpload: true,
    automaticallyMoveRejectedCandidatesToTalentPool: true,
    onboardingWorkflow: 'standard',
    defaultOnboardingPlanId: '',
    autoCreateEmployeeFromCandidate: true,
    automaticallyActivateEmployeeAfterSuccessfulOnboarding: false,
    defaultRecruiterAssignmentRuleId: '',
    defaultHiringManagerAssignmentRuleId: '',
    defaultInterviewPanelRuleId: '',
    onboardingChecklistTemplate: 'standard',
    automaticallyStartOnboardingAfterHiring: true,
    requireMandatoryOnboardingTasksBeforeActivation: true,
    requireOfferApprovalBeforeHiring: false,
    requireBackgroundVerificationBeforeHiring: false,
    requireDocumentVerificationBeforeEmployeeActivation: true,
    candidateDocumentChecklistId: '',
    mandatoryEmployeeDocumentChecklistId: '',
    defaultCandidateEmailTemplateId: '',
    defaultOfferLetterTemplateId: '',
    defaultRejectionEmailTemplateId: '',
    defaultWelcomeEmailTemplateId: '',
    automaticallyCloseJobOpeningWhenPositionsFilled: true,
    automaticallyScheduleOnboardingTasks: true,
    notifyHiringManagerWhenCandidateHired: true,
    notifyEmployeeWhenOnboardingStarts: true,
    keepEmployeeAsDraftUntilOnboardingComplete: true,
    preventEmployeeActivationUntilMandatoryFieldsCompleted: true,
    resumeParsingEnabled: true,
  },
  documents: {
    maxUploadSizeMb: 10,
    allowedExtensions: 'pdf,doc,docx,png,jpg,jpeg',
    blockedExtensions: 'exe,bat,cmd,js,sh',
    allowedMimeTypes: '',
    virusScanRequired: false,
    allowMultipleFilesPerRecord: true,
    maximumFilesPerRecord: 10,
    archiveAfterMonths: 24,
    storageProvider: 'INTERNAL',
    retentionPolicy: 'ARCHIVE_ONLY',
    deleteAfterYears: 7,
    compressionEnabled: false,
    versioningEnabled: true,
    maximumVersions: 10,
    requireDocumentCategories: true,
    requireDescription: false,
    requireDocumentNumber: false,
    encryptDocuments: false,
    auditDownloads: true,
    watermarkDownloads: false,
    disableExternalDownloads: false,
    requireOwner: false,
    requireExpiryDate: false,
    requireEffectiveDate: false,
    requireClassification: false,
    allowDuplicateFile: true,
    duplicateDetectionStrategy: 'FILE_HASH_RECORD',
    requireExpiryForExpirableCategories: true,
    blockExpiredDocuments: false,
    warnBeforeExpiryDays: 30,
  },
  branding: {
    appTitle: 'DijiPeople',
    brandName: 'DijiPeople',
    legalCompanyName: '',
    shortBrandName: '',
    brandDescription: '',
    // Darkened from #059669 (3.76:1 on white) so default-theme text and white-on-
    // accent controls meet WCAG AA 4.5:1 (DP-QA-013). Tenants that already store a
    // colour keep it.
    primaryColor: '#047857',
    secondaryColor: '#065f46',
    accentColor: '#34D399',
    backgroundColor: '#f8fafc',
    surfaceColor: '#ffffff',
    textColor: '#0f172a',
    mutedTextColor: '#64748b',
    borderColor: '#e2e8f0',
    sidebarBackgroundColor: '#0f172a',
    sidebarTextColor: '#e5e7eb',
    sidebarActiveBackgroundColor: '#047857',
    sidebarActiveTextColor: '#ffffff',
    successColor: '#16a34a',
    warningColor: '#f59e0b',
    dangerColor: '#dc2626',
    infoColor: '#3b82f6',
    fontFamily: 'INTER',
    themeMode: 'LIGHT',
    density: 'COMFORTABLE',
    radius: 'LARGE',
    shadow: 'SOFT',
    navigationLayout: 'SIDEBAR',
    appBackgroundColor: '#f5f0e8',
    appSurfaceColor: '#fffaf4',
    pageGradientStartColor: '#fffcf7',
    pageGradientEndColor: '#f5f0e8',
    cardGradientStartColor: '#ffffff',
    cardGradientEndColor: '#d6f4ee',
    defaultThemeMode: 'LIGHT',
    sidebarStyle: 'DEFAULT',
    uiDensity: 'COMFORTABLE',
    supportEmail: '',
    hrContactEmail: '',
    replyToEmail: '',
    supportPhone: '',
    privacyPolicyUrl: '',
    termsOfUseUrl: '',
    websiteUrl: '',
    helpCenterUrl: '',
    officeAddress: '',
    /*
     * Deliberately empty. This is a white-label platform, so a tenant that has
     * not uploaded its own artwork must show no logo rather than inherit the
     * vendor's - otherwise DijiPeople branding appears inside a customer's
     * workspace. Platform-owned surfaces carry the shipped assets instead.
     */
    logoUrl: '',
    logoDocumentId: '',
    squareLogoUrl: '',
    squareLogoDocumentId: '',
    faviconUrl: '',
    faviconDocumentId: '',
    loginBannerImageUrl: '',
    loginBannerImageDocumentId: '',
    emailHeaderLogoUrl: '',
    emailHeaderLogoDocumentId: '',
    portalTagline: '',
    welcomeTitle: '',
    welcomeSubtitle: '',
    footerText: 'Powered by DijiPeople',
    dashboardGreeting: '',
    employeePortalMessage: '',
    emptyStateMessage: '',
    emailSenderName: '',
    emailFooterText: '',
    emailBrandColor: '#0f766e',
    showLogoInEmails: true,
    showBrandingOnLoginPage: true,
    showBrandingInEmployeePortal: true,
    showBrandingInReports: true,
    showCompanyNameInBrowserTitle: true,
    enableWhiteLabelSupportDetails: false,
  },
  notifications: {
    inAppEnabled: true,
    emailEnabled: true,
    browserPushEnabled: false,
    digestEnabled: true,
    approvalDigestEnabled: true,
    instantApprovalRequestEnabled: true,
    approvalDecisionEnabled: true,
    escalationReminderEnabled: true,
    onboardingReminderEnabled: true,
    newJoinerAnnouncementEnabled: true,
    profileCompletionReminderEnabled: true,
    documentExpiryReminderEnabled: true,
    timesheetReminderEnabled: true,
    lateCheckInAlertEnabled: false,
    leaveRequestNotificationEnabled: true,
    attendanceRegularizationEnabled: false,
    leaveDecisionEmailEnabled: true,
    digestFrequency: 'DAILY',
    defaultReminderLeadDays: 2,
    maxReminderAttempts: 3,
    quietHoursEnabled: false,
    quietHoursWindow: '22:00-07:00',
    notifyReportingManagersOnly: true,
    notifyHrTeamForEmployeeChanges: true,
    notifyEmployeesDirectly: true,
    showNotificationPreviewInApp: true,
  },
  security: {
    minimumPasswordLength: 12,
    requireUppercase: true,
    requireLowercase: true,
    requireNumber: true,
    requireSpecialCharacter: true,
    passwordExpiryDays: 0,
    passwordHistoryCount: 5,
    failedAttemptsBeforeLock: 5,
    lockDurationMinutes: 30,
    allowRememberMe: true,
    requireEmailVerification: true,
    /*
     * BUG-3355 — the owner decided concurrent sessions are allowed by
     * default. Signing in on a second device used to silently end the first
     * session for every tenant that had never visited this screen, because
     * the enforcement code read an absent setting as "single session only".
     * See ADR-0009 and `TenantAuthPolicyService`
     * (`common/security/tenant-auth-policy.service.ts`), which is what
     * actually enforces this value — this catalog entry exists so the value
     * is visible and editable, not because it is read directly.
     */
    allowMultipleActiveSessions: true,
    sessionTimeoutMinutes: 480,
    refreshTokenExpiryDays: 30,
    absoluteSessionLifetimeDays: 30,
    idleTimeoutMinutes: 480,
    invitationExpiryHours: 72,
    allowInvitationResend: true,
    passwordSetupRequiredBeforeFirstLogin: true,
    /*
     * ADR-0019 — enforced at sign-in through `TenantAuthPolicyService`. Only
     * TOTP is implemented, so that is the method; the former 'EMAIL' default
     * was never read by anything.
     */
    mfaRequired: false,
    mfaMethod: 'TOTP',
    rememberTrustedDevice: false,
  },
  system: {
    dateFormat: 'MM/dd/yyyy',
    timeFormat: '12h',
    locale: 'en-US',
    uiDensity: 'comfortable',
    defaultThemeMode: 'light',
    defaultDashboardView: 'admin',
    defaultLandingModule: 'overview',
    defaultWeekStartDay: 'MONDAY',
    defaultRecordsPerPage: '25',
    enableStickyFilters: true,
    defaultTimezone: 'UTC',
    defaultCurrency: 'USD',
    defaultLanguage: 'en',
    autoLogoutMinutes: 15,
    showHelpTips: true,
    /*
     * WP-18.S2. The thresholds behind the work operations center's health alerts and
     * readings. The defaults are the constants the center shipped with, so a tenant
     * that never sets one sees exactly what it saw before. Bounds are enforced on
     * write (OPERATIONS_THRESHOLD_BOUNDS) and again when read.
     */
    workOpsOvertimePercent: 10,
    workOpsOvertimeMinDays: 5,
    workOpsMissingTimePercent: 50,
    workOpsMissingTimeMinCapacityMinutes: 2400,
    workOpsOverAllocationPercent: 110,
    workOpsUnderAllocationPercent: 40,
    workOpsLowOutputPercent: 50,
  },
};

export const TENANT_FEATURE_DEFINITIONS = [
  {
    key: 'employees',
    label: 'Employees',
    description:
      'Employee directory, profiles, lifecycle actions, and hierarchy.',
    defaultEnabled: true,
    categoryKey: 'core-hr',
    categoryLabel: 'Core HR',
    categoryOrder: 10,
    sortOrder: 10,
    icon: 'users',
    isVisible: true,
  },
  {
    key: 'organization',
    label: 'Organization',
    description:
      'Departments, designations, locations, and shared org master data.',
    defaultEnabled: true,
    categoryKey: 'core-hr',
    categoryLabel: 'Core HR',
    categoryOrder: 10,
    sortOrder: 20,
    icon: 'building-2',
    isVisible: true,
  },
  {
    key: 'leave',
    label: 'Leave',
    description: 'Leave types, policies, requests, and approval flows.',
    defaultEnabled: true,
    categoryKey: 'workforce',
    categoryLabel: 'Workforce Operations',
    categoryOrder: 20,
    sortOrder: 10,
    icon: 'calendar-days',
    isVisible: true,
  },
  {
    key: 'attendance',
    label: 'Attendance',
    description:
      'Check-ins, daily attendance entries, and attendance operations.',
    defaultEnabled: true,
    categoryKey: 'workforce',
    categoryLabel: 'Workforce Operations',
    categoryOrder: 20,
    sortOrder: 20,
    icon: 'clock-3',
    isVisible: true,
  },
  {
    key: 'timesheets',
    label: 'Timesheets',
    // Sentence case, not the raw enum spelling — this string is published on
    // the public /features and /plans pages (BUG-1307). "Monthly" is accurate
    // rather than a hedge: `Timesheet` is keyed `@@unique([tenantId,
    // employeeId, year, month])`, so a timesheet period *is* a calendar month.
    description: 'Monthly timesheets, submission, and approval workflows.',
    defaultEnabled: true,
    categoryKey: 'workforce',
    categoryLabel: 'Workforce Operations',
    categoryOrder: 20,
    sortOrder: 30,
    icon: 'clipboard-list',
    isVisible: true,
  },
  {
    key: 'projects',
    label: 'Projects',
    description: 'Projects, project staffing, and timesheet project selection.',
    defaultEnabled: true,
    categoryKey: 'work-management',
    categoryLabel: 'Work Management',
    categoryOrder: 30,
    sortOrder: 10,
    icon: 'folder-kanban',
    isVisible: true,
  },
  /*
   * Work management, sold on Growth and Enterprise (owner decision, ADR-0032):
   * work items, queues, blockers, contributions and evidence, duties, meetings
   * and decisions, daily updates, work profiles, stakeholder digests and basic
   * utilization. Starter keeps basic HR tasks only.
   */
  {
    key: 'work-management',
    label: 'Work Management',
    description:
      'Work items, queues, duties, meetings, decisions, daily updates, and work profiles.',
    defaultEnabled: true,
    categoryKey: 'work-management',
    categoryLabel: 'Work Management',
    categoryOrder: 30,
    sortOrder: 20,
    icon: 'list-todo',
    isVisible: true,
  },
  /*
   * Advanced work intelligence and automation, and ALM packaging of work
   * components. Enterprise only. Enforced in the service layer
   * (TenantEntitlementService.assertEntitled), not by a route gate, because the
   * routes it protects live in controllers every work-management tenant uses.
   */
  {
    key: 'work-intelligence',
    label: 'Work Intelligence',
    description:
      'Advanced work intelligence, automation, and packaging of work components.',
    defaultEnabled: true,
    categoryKey: 'work-management',
    categoryLabel: 'Work Management',
    categoryOrder: 30,
    sortOrder: 30,
    icon: 'brain-circuit',
    isVisible: true,
  },
  {
    key: 'recruitment',
    label: 'Recruitment',
    description: 'Job openings, candidates, applications, and hiring pipeline.',
    defaultEnabled: true,
    categoryKey: 'talent',
    categoryLabel: 'Talent',
    categoryOrder: 40,
    sortOrder: 10,
    icon: 'user-plus',
    isVisible: true,
  },
  {
    key: 'onboarding',
    label: 'Onboarding',
    description:
      'Template-driven onboarding plans, tasks, and progress tracking.',
    defaultEnabled: true,
    categoryKey: 'talent',
    categoryLabel: 'Talent',
    categoryOrder: 40,
    sortOrder: 20,
    icon: 'list-checks',
    isVisible: true,
  },
  {
    key: 'documents',
    label: 'Documents',
    description:
      'Shared document metadata and cross-module document references.',
    defaultEnabled: true,
    categoryKey: 'platform',
    categoryLabel: 'Platform',
    categoryOrder: 50,
    sortOrder: 10,
    icon: 'file-stack',
    isVisible: true,
  },
  {
    key: 'notifications',
    label: 'Notifications',
    description:
      'Internal notification delivery and future communication hooks.',
    defaultEnabled: true,
    categoryKey: 'platform',
    categoryLabel: 'Platform',
    categoryOrder: 50,
    sortOrder: 20,
    icon: 'bell',
    isVisible: true,
  },
  {
    key: 'branding',
    label: 'Branding',
    description:
      'Tenant-level brand identity values for future white-label settings.',
    defaultEnabled: true,
    categoryKey: 'platform',
    categoryLabel: 'Platform',
    categoryOrder: 50,
    sortOrder: 30,
    icon: 'palette',
    isVisible: true,
  },
  /*
   * Sold separately from Attendance, which is what the agent captures for.
   *
   * Final product decision: Enterprise and Custom only. This key gates the whole
   * agent surface — login/refresh, device enrolment, sessions, heartbeats,
   * settings, and DLP ingest and review. Attendance *hardware* integrations
   * (`attendance-integrations`) are a different capability and are not affected.
   * A downgraded tenant keeps nothing implicitly; only an explicit grandfather
   * override (ADR-0009) can extend access. See ADR-0028; this supersedes the
   * earlier "agent sync stays on attendance" carve-out.
   */
  {
    key: 'desktop-agent',
    label: 'Desktop Agent',
    description:
      'The attendance desktop agent: installers, enrolment, and agent policy.',
    defaultEnabled: true,
    categoryKey: 'platform',
    categoryLabel: 'Platform',
    categoryOrder: 50,
    sortOrder: 40,
    icon: 'monitor-smartphone',
    isVisible: true,
  },
  /*
   * Attendance hardware, sold apart from Attendance itself.
   *
   * Attendance is on every plan, so attaching terminals and the on-premise
   * gateway to that key gave a Starter tenant eight pages of enterprise
   * integration machinery for free. This key carries them instead: ZKTeco
   * terminals, the .NET gateway, device provisioning, employee mapping and sync
   * history. Web and desktop check-in stay on `attendance`.
   *
   * Gated at the settings surface only. `attendance-integrations` stays in
   * ENTITLEMENT_UNGATED_MODULES for the reason recorded there — two of its
   * controllers carry no AuthenticatedUser, and refusing a gateway that is
   * already dialling a customer's network is an integration break. See ADR-0005.
   */
  {
    key: 'attendance-integrations',
    label: 'Attendance Devices & Gateways',
    description:
      'Attendance terminals, the on-premise gateway, device provisioning, and employee mapping.',
    defaultEnabled: true,
    categoryKey: 'workforce',
    categoryLabel: 'Workforce Operations',
    categoryOrder: 20,
    sortOrder: 40,
    icon: 'router',
    isVisible: true,
  },
  /*
   * Retention policy, compliance exports and the two audit histories.
   *
   * Audit history is arguably table stakes rather than a compliance tier, and
   * this key deliberately includes it because the four pages are read together —
   * an export is assembled from the histories. If that proves wrong the split is
   * a one-line change to the attribution map, not to this catalog.
   */
  {
    key: 'compliance',
    label: 'Compliance & Retention',
    description:
      'Audit history, data access evidence, retention policy, and compliance exports.',
    defaultEnabled: true,
    categoryKey: 'platform',
    categoryLabel: 'Platform',
    categoryOrder: 50,
    sortOrder: 50,
    icon: 'scroll-text',
    isVisible: true,
  },
  /*
   * Essential email branding (organisation name, logo, accent, standard
   * footer) is NOT a feature: every plan gets it. These two keys sell what sits
   * above it. Neither is a template designer; that is out of scope.
   */
  {
    key: 'email-template-customization',
    label: 'Email Template Customization',
    description:
      'Create, edit and clone the wording of the tenant email templates.',
    defaultEnabled: true,
    categoryKey: 'platform',
    categoryLabel: 'Platform',
    categoryOrder: 50,
    sortOrder: 70,
    icon: 'mail-plus',
    isVisible: true,
  },
  {
    key: 'email-white-label',
    label: 'Email White-Label',
    description:
      'Send transactional email without the DijiPeople attribution footer.',
    defaultEnabled: true,
    categoryKey: 'platform',
    categoryLabel: 'Platform',
    categoryOrder: 50,
    sortOrder: 75,
    icon: 'badge-check',
    isVisible: true,
  },
  /*
   * Basic import and export of the tenant's own records: CSV/XLSX templates,
   * validation with row-level errors, and secure exports. Sold on EVERY plan
   * (final product decision, RUN-005 follow-up). The modules it reaches are
   * gated individually and by role, so this is the bulk path, not access to data
   * the tenant could not otherwise see. This key replaces the Growth-only
   * `data-management`; see the data-model migration that renames it.
   */
  {
    key: 'data-import-export',
    label: 'Import & Export',
    description:
      'Basic bulk import and export of tenant records, with templates.',
    defaultEnabled: true,
    categoryKey: 'platform',
    categoryLabel: 'Platform',
    categoryOrder: 50,
    sortOrder: 60,
    icon: 'arrow-down-up',
    isVisible: true,
  },
  /*
   * The premium tier of data management: advanced mappings, scheduled jobs,
   * complex transformations and integrations. Deliberately a separate key so
   * unlocking basic import/export on Starter can never unlock these. No such
   * route exists yet; anything built for this tier must be gated with this key.
   */
  {
    key: 'advanced-data-management',
    label: 'Advanced Data Management',
    description:
      'Saved mappings, scheduled jobs, transformations and data integrations.',
    defaultEnabled: true,
    categoryKey: 'platform',
    categoryLabel: 'Platform',
    categoryOrder: 50,
    sortOrder: 65,
    icon: 'database-zap',
    isVisible: true,
  },
  {
    key: 'payroll',
    label: 'Payroll',
    description:
      'Payroll cycles, employee compensation, and draft payroll runs.',
    defaultEnabled: true,
    categoryKey: 'payroll-finance',
    categoryLabel: 'Payroll & Finance',
    categoryOrder: 60,
    sortOrder: 10,
    icon: 'wallet',
    isVisible: true,
  },
] as const;
