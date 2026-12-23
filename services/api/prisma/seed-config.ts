import { config as loadEnv } from 'dotenv';
import { resolve } from 'node:path';
import {
  EmailProviderType,
  EmailTemplateStatus,
  NotificationChannel,
  NotificationDisplayMode,
  NotificationRecipientResolverType,
  Prisma,
  WorkWeekday,
  type PrismaClient,
  type CustomizationFieldDataType,
  type CustomizationSolutionComponentType,
} from '@prisma/client';
import {
  sinkEmailProvidersRetired,
  type EmailProviderEnvironment,
} from '@repo/config';
import { createPrismaClient } from './create-prisma-client';
import { bootstrapCommercialDefaults } from '../src/modules/super-admin/commercial-bootstrap';
import {
  DEFAULT_LEAVE_TYPES,
  ensureDefaultLeaveTypes,
} from '../src/modules/leave/default-leave-types';
import { PermissionBootstrapService } from '../src/modules/permissions/permission-bootstrap.service';
import {
  repairUnroutableDefaultApprovalMatrices,
  seedDefaultApprovalMatrices,
} from '../src/modules/approvals/default-approval-matrices';
import { NOTIFICATION_EVENT_CATALOG } from '../src/modules/notifications/notification-events.catalog';
import { RETIRED_EVENT_ALIASES } from '../src/modules/notifications/notification-events.catalog';
import {
  containsPlaceholderCopy,
  planSystemTemplateWrite,
  RETIRED_TENANT_DEFAULT_TEMPLATE_SUFFIX,
  SYSTEM_EMAIL_TEMPLATES,
} from '../src/modules/notifications/notification-events.catalog';
import { buildTenantNotificationScopeKey } from '../src/modules/notifications/notifications.constants';
import {
  isDesignerColumn,
  isViewDesignerColumn,
  SYSTEM_CUSTOMIZATION_TABLE_KEYS,
  SYSTEM_CUSTOMIZATION_TABLES,
} from '../src/modules/customization/customization.registry';
import {
  DEFAULT_CITIES,
  DEFAULT_COUNTRIES,
  DEFAULT_DOCUMENT_CATEGORIES,
  DEFAULT_DOCUMENT_TYPES,
  DEFAULT_RELATION_TYPES,
  DEFAULT_STATES,
} from '../src/modules/lookups/lookups.catalog';

loadEnv({ path: resolve(__dirname, '../.env') });
loadEnv();

const prisma = createPrismaClient();

const AUTH_EVENT_CODES = [
  'AUTH_ACCOUNT_ACTIVATION',
  'AUTH_PASSWORD_RESET',
  'AUTH_OTP',
] as const;
/*
 * ITEM-0115 - no longer seeded (see `seedTenantWorkforceReferenceData`); the
 * product decision, 2026-09-11, was to stop provisioning departments with no
 * business unit rather than invent a default business unit to assign them
 * to. This list stays defined only so the two call sites below can still
 * recognise a tenant's *existing* rows with these codes - backfilling
 * `defaultWorkScheduleId` on them, and no longer requiring their presence in
 * `verifyRequiredSeedData`. It is deliberately not deleted from a live
 * tenant that already has them.
 */
const DEFAULT_DEPARTMENTS = [
  { code: 'HR', name: 'Human Resources' },
  { code: 'OPS', name: 'Operations' },
  { code: 'FIN', name: 'Finance' },
  { code: 'IT', name: 'Information Technology' },
] as const;

const DEFAULT_DESIGNATIONS = [
  { name: 'Chief Executive Officer', level: 'Executive' },
  { name: 'HR Manager', level: 'Manager' },
  { name: 'Line Manager', level: 'Manager' },
  { name: 'Employee', level: 'Professional' },
] as const;

const DEFAULT_EMPLOYEE_LEVELS = [
  { code: 'EXEC', name: 'Executive', rank: 10 },
  { code: 'MGR', name: 'Manager', rank: 20 },
  { code: 'PRO', name: 'Professional', rank: 30 },
  { code: 'ASSOC', name: 'Associate', rank: 40 },
] as const;

type TenantSeedTarget = { id: string; name: string };

const DEFAULT_NOTIFICATION_TEMPLATES = [
  [
    'leave.request.submitted.approver',
    'leave',
    'Leave request needs approval',
    '{{employeeName}} submitted {{leaveTypeName}} leave.',
    'Open the leave request to review the approval action.',
  ],
  [
    'leave.request.approved.employee',
    'leave',
    'Leave request approved',
    'Your {{leaveTypeName}} leave request was approved.',
    'Open the leave request for details.',
  ],
  [
    'leave.request.rejected.employee',
    'leave',
    'Leave request rejected',
    'Your {{leaveTypeName}} leave request was rejected.',
    'Open the leave request for details.',
  ],
  [
    'leave.request.returned.employee',
    'leave',
    'Leave request returned',
    'Your {{leaveTypeName}} leave request was returned.',
    'Open the leave request for details.',
  ],
  [
    'leave.request.escalated',
    'leave',
    'Leave approval escalated',
    '{{employeeName}} leave request breached SLA.',
    'Open the related approval request to review escalation.',
  ],
  [
    'attendance.correction.submitted.approver',
    'attendance',
    'Attendance correction needs approval',
    '{{employeeName}} submitted an attendance correction.',
    'Open the correction request to review it.',
  ],
  [
    'attendance.correction.approved.employee',
    'attendance',
    'Attendance correction approved',
    'Your attendance correction was approved.',
    'Open the correction request for details.',
  ],
  [
    'attendance.correction.rejected.employee',
    'attendance',
    'Attendance correction rejected',
    'Your attendance correction was rejected.',
    'Open the correction request for details.',
  ],
  [
    'attendance.correction.updated.employee',
    'attendance',
    'Attendance record updated',
    'Your attendance record was updated.',
    'Open the attendance record for details.',
  ],
  [
    'attendance.exception.detected.manager',
    'attendance',
    'Attendance exception detected',
    '{{employeeName}} has an attendance exception.',
    'Open the attendance record to review the exception.',
  ],
  [
    'employee.document.uploaded.hr',
    'employee',
    'Employee document needs validation',
    '{{employeeName}} uploaded a document for validation.',
    'Open the employee profile to review the document.',
  ],
  [
    'employee.document.expiring.employee',
    'employee',
    'Employee document expiring',
    'Your document {{documentName}} is expiring soon.',
    'Open your profile to update the document.',
  ],
  [
    'employee.profile.change.submitted.hr',
    'employee',
    'Profile change needs review',
    '{{employeeName}} submitted a profile change.',
    'Open the employee profile to review the change.',
  ],
  [
    'employee.onboarding.task.assigned',
    'employee',
    'Onboarding task assigned',
    'A new onboarding task was assigned to you.',
    'Open the related onboarding record to continue.',
  ],
  [
    'training.assignment.reminder',
    'training',
    'Training reminder',
    '{{message}}',
    'Open your training assignments to continue.',
  ],
  [
    'announcement.published',
    'announcement',
    'New announcement',
    '{{message}}',
    'Open announcements to read it.',
  ],
  [
    'service.case.submitted',
    'serviceCase',
    'New service case',
    '{{message}}',
    'Open service cases to continue.',
  ],
  [
    'service.case.updated',
    'serviceCase',
    'Your case was updated',
    '{{message}}',
    'Open service cases to continue.',
  ],
  [
    'service.case.escalated',
    'serviceCase',
    'Case past its service level',
    '{{message}}',
    'Open service cases to continue.',
  ],
  [
    'survey.opened',
    'survey',
    'Survey to answer',
    '{{message}}',
    'Open surveys to answer it.',
  ],
  [
    'survey.reminder',
    'survey',
    'Survey reminder',
    '{{message}}',
    'Open surveys to answer it.',
  ],
  [
    'policy.acknowledgement.requested',
    'policyAcknowledgement',
    'Policy to acknowledge',
    '{{message}}',
    'Open policy acknowledgements to read and acknowledge it.',
  ],
  [
    'policy.acknowledgement.reminder',
    'policyAcknowledgement',
    'Policy acknowledgement reminder',
    '{{message}}',
    'Open policy acknowledgements to read and acknowledge it.',
  ],
  [
    'certification.expiry.reminder',
    'certification',
    'Certificate reminder',
    '{{message}}',
    'Open your certificates to renew.',
  ],
  [
    'work.asset.return.requested',
    'work',
    'Asset return requested',
    '{{message}}',
    'Open the asset register to collect it.',
  ],
  [
    'clearance.completed',
    'work',
    'Clearance completed',
    '{{message}}',
    'Open clearance to see the outcome.',
  ],
  [
    'work.asset.warranty.expiring',
    'work',
    'Asset warranty expiring',
    '{{message}}',
    'Open the asset register to plan the renewal or replacement.',
  ],
  [
    'work.asset.maintenance.due',
    'work',
    'Asset maintenance due',
    '{{message}}',
    'Open the asset register to plan the work.',
  ],
  [
    'work.asset.report.filed',
    'work',
    'Asset loss or damage reported',
    '{{message}}',
    'Open the asset register to review the report.',
  ],
  [
    'access.request.submitted',
    'work',
    'Access request submitted',
    '{{message}}',
    'Open the access requests to decide it.',
  ],
  [
    'access.request.approved',
    'work',
    'Access request approved',
    '{{message}}',
    'Open the access requests to provision it.',
  ],
  [
    'access.request.rejected',
    'work',
    'Access request rejected',
    '{{message}}',
    'Open your access requests to see why.',
  ],
  [
    'access.request.provisioned',
    'work',
    'Access provisioned',
    '{{message}}',
    'Open your access requests.',
  ],
  [
    'access.request.revoked',
    'work',
    'Access revoked',
    '{{message}}',
    'Open your access requests.',
  ],
] as const;

const DEFAULT_NOTIFICATION_RULES = [
  [
    'leave',
    'leave.request.submitted.approver',
    NotificationRecipientResolverType.APPROVAL_ASSIGNEE,
    'leave.request.submitted.approver',
    NotificationDisplayMode.POPUP_AND_BELL,
    1,
    true,
    {},
  ],
  [
    'leave',
    'leave.request.approved.employee',
    NotificationRecipientResolverType.RECORD_OWNER,
    'leave.request.approved.employee',
    NotificationDisplayMode.BELL_ONLY,
    3,
    false,
    {},
  ],
  [
    'leave',
    'leave.request.rejected.employee',
    NotificationRecipientResolverType.RECORD_OWNER,
    'leave.request.rejected.employee',
    NotificationDisplayMode.POPUP_AND_BELL,
    2,
    false,
    {},
  ],
  [
    'leave',
    'leave.request.returned.employee',
    NotificationRecipientResolverType.RECORD_OWNER,
    'leave.request.returned.employee',
    NotificationDisplayMode.POPUP_AND_BELL,
    2,
    true,
    {},
  ],
  [
    'leave',
    'leave.request.escalated',
    NotificationRecipientResolverType.APPROVAL_ASSIGNEE,
    'leave.request.escalated',
    NotificationDisplayMode.POPUP_AND_BELL,
    1,
    true,
    {},
  ],
  [
    'attendance',
    'attendance.correction.submitted.approver',
    NotificationRecipientResolverType.APPROVAL_ASSIGNEE,
    'attendance.correction.submitted.approver',
    NotificationDisplayMode.POPUP_AND_BELL,
    1,
    true,
    {},
  ],
  [
    'attendance',
    'attendance.correction.approved.employee',
    NotificationRecipientResolverType.RECORD_OWNER,
    'attendance.correction.approved.employee',
    NotificationDisplayMode.BELL_ONLY,
    3,
    false,
    {},
  ],
  [
    'attendance',
    'attendance.correction.rejected.employee',
    NotificationRecipientResolverType.RECORD_OWNER,
    'attendance.correction.rejected.employee',
    NotificationDisplayMode.POPUP_AND_BELL,
    2,
    false,
    {},
  ],
  [
    'attendance',
    'attendance.correction.updated.employee',
    NotificationRecipientResolverType.RECORD_OWNER,
    'attendance.correction.updated.employee',
    NotificationDisplayMode.BELL_ONLY,
    3,
    false,
    {},
  ],
  [
    'attendance',
    'attendance.exception.detected.manager',
    NotificationRecipientResolverType.REPORTING_MANAGER,
    'attendance.exception.detected.manager',
    NotificationDisplayMode.POPUP_AND_BELL,
    2,
    true,
    {},
  ],
  [
    'employee',
    'employee.document.uploaded.hr',
    NotificationRecipientResolverType.HR_ROLE,
    'employee.document.uploaded.hr',
    NotificationDisplayMode.POPUP_AND_BELL,
    2,
    true,
    { roleKey: 'hr' },
  ],
  [
    'employee',
    'employee.document.expiring.employee',
    NotificationRecipientResolverType.RECORD_OWNER,
    'employee.document.expiring.employee',
    NotificationDisplayMode.POPUP_AND_BELL,
    2,
    true,
    {},
  ],
  [
    'employee',
    'employee.profile.change.submitted.hr',
    NotificationRecipientResolverType.HR_ROLE,
    'employee.profile.change.submitted.hr',
    NotificationDisplayMode.POPUP_AND_BELL,
    2,
    true,
    { roleKey: 'hr' },
  ],
  [
    'employee',
    'employee.onboarding.task.assigned',
    NotificationRecipientResolverType.CUSTOM_USER,
    'employee.onboarding.task.assigned',
    NotificationDisplayMode.POPUP_AND_BELL,
    2,
    true,
    {},
  ],
  [
    'training',
    'training.assignment.reminder',
    NotificationRecipientResolverType.CUSTOM_USER,
    'training.assignment.reminder',
    NotificationDisplayMode.BELL_ONLY,
    2,
    true,
    {},
  ],
  [
    'announcement',
    'announcement.published',
    NotificationRecipientResolverType.CUSTOM_USER,
    'announcement.published',
    NotificationDisplayMode.BELL_ONLY,
    2,
    true,
    {},
  ],
  [
    'serviceCase',
    'service.case.submitted',
    NotificationRecipientResolverType.CUSTOM_USER,
    'service.case.submitted',
    NotificationDisplayMode.BELL_ONLY,
    2,
    true,
    {},
  ],
  [
    'serviceCase',
    'service.case.updated',
    NotificationRecipientResolverType.CUSTOM_USER,
    'service.case.updated',
    NotificationDisplayMode.BELL_ONLY,
    2,
    true,
    {},
  ],
  [
    'serviceCase',
    'service.case.escalated',
    NotificationRecipientResolverType.CUSTOM_USER,
    'service.case.escalated',
    NotificationDisplayMode.BELL_ONLY,
    2,
    true,
    {},
  ],
  [
    'survey',
    'survey.opened',
    NotificationRecipientResolverType.CUSTOM_USER,
    'survey.opened',
    NotificationDisplayMode.BELL_ONLY,
    2,
    true,
    {},
  ],
  [
    'survey',
    'survey.reminder',
    NotificationRecipientResolverType.CUSTOM_USER,
    'survey.reminder',
    NotificationDisplayMode.BELL_ONLY,
    2,
    true,
    {},
  ],
  [
    'policyAcknowledgement',
    'policy.acknowledgement.requested',
    NotificationRecipientResolverType.CUSTOM_USER,
    'policy.acknowledgement.requested',
    NotificationDisplayMode.BELL_ONLY,
    2,
    true,
    {},
  ],
  [
    'policyAcknowledgement',
    'policy.acknowledgement.reminder',
    NotificationRecipientResolverType.CUSTOM_USER,
    'policy.acknowledgement.reminder',
    NotificationDisplayMode.BELL_ONLY,
    2,
    true,
    {},
  ],
  [
    'certification',
    'certification.expiry.reminder',
    NotificationRecipientResolverType.CUSTOM_USER,
    'certification.expiry.reminder',
    NotificationDisplayMode.BELL_ONLY,
    2,
    true,
    {},
  ],
  [
    'work',
    'work.asset.return.requested',
    NotificationRecipientResolverType.CUSTOM_USER,
    'work.asset.return.requested',
    NotificationDisplayMode.BELL_ONLY,
    2,
    true,
    {},
  ],
  [
    'work',
    'clearance.completed',
    NotificationRecipientResolverType.CUSTOM_USER,
    'clearance.completed',
    NotificationDisplayMode.BELL_ONLY,
    2,
    true,
    {},
  ],
  [
    'work',
    'work.asset.warranty.expiring',
    NotificationRecipientResolverType.CUSTOM_USER,
    'work.asset.warranty.expiring',
    NotificationDisplayMode.BELL_ONLY,
    2,
    true,
    {},
  ],
  [
    'work',
    'work.asset.maintenance.due',
    NotificationRecipientResolverType.CUSTOM_USER,
    'work.asset.maintenance.due',
    NotificationDisplayMode.BELL_ONLY,
    2,
    true,
    {},
  ],
  [
    'work',
    'work.asset.report.filed',
    NotificationRecipientResolverType.CUSTOM_USER,
    'work.asset.report.filed',
    NotificationDisplayMode.BELL_ONLY,
    2,
    true,
    {},
  ],
  [
    'work',
    'access.request.submitted',
    NotificationRecipientResolverType.CUSTOM_USER,
    'access.request.submitted',
    NotificationDisplayMode.BELL_ONLY,
    2,
    true,
    {},
  ],
  [
    'work',
    'access.request.approved',
    NotificationRecipientResolverType.CUSTOM_USER,
    'access.request.approved',
    NotificationDisplayMode.BELL_ONLY,
    2,
    true,
    {},
  ],
  [
    'work',
    'access.request.rejected',
    NotificationRecipientResolverType.CUSTOM_USER,
    'access.request.rejected',
    NotificationDisplayMode.BELL_ONLY,
    2,
    true,
    {},
  ],
  [
    'work',
    'access.request.provisioned',
    NotificationRecipientResolverType.CUSTOM_USER,
    'access.request.provisioned',
    NotificationDisplayMode.BELL_ONLY,
    2,
    true,
    {},
  ],
  [
    'work',
    'access.request.revoked',
    NotificationRecipientResolverType.CUSTOM_USER,
    'access.request.revoked',
    NotificationDisplayMode.BELL_ONLY,
    2,
    true,
    {},
  ],
] as const;

export async function runSeedConfig() {
  if (!process.env.DATABASE_URL?.trim()) {
    throw new Error('DATABASE_URL is required to seed config data.');
  }

  const tenants = await prisma.tenant.findMany({
    select: { id: true, name: true },
    orderBy: { createdAt: 'asc' },
  });

  console.log(
    `Found ${tenants.length} tenant(s) for notification config seeding.`,
  );

  // DijiPeople's own commercial configuration — plans, markets and their
  // authoritative prices.
  //
  // BUG-0030: this used to happen as a side effect of reading the Admin Plans
  // list, so a production GET created rows and hit a unique constraint. It now
  // runs here, which means it runs on every deployment via `npm run release:api`
  // (migrate:deploy -> seed:config -> seed:verify -> seed:admin) and nowhere in
  // the request path. It is idempotent and safe to run concurrently.
  //
  // It also *converges* rather than only creating: a plan whose name or
  // features have drifted is corrected, a price standing on terms the
  // catalogue no longer states is superseded, and a plan the catalogue has
  // dropped is withdrawn from sale. Before that, a database seeded prior to a
  // catalogue change kept its old plans and old amounts however many times
  // this ran.
  const commercial = await bootstrapCommercialDefaults(prisma);
  for (const warning of commercial.warnings) {
    console.warn(`Commercial bootstrap: ${warning}`);
  }

  await seedNotificationConfig(prisma);
  await seedSystemEmailTemplates(prisma);
  await seedPlatformOperationalSettings(prisma);
  await seedPlatformNumberSequences(prisma);
  await seedPlatformTeams(prisma);
  await seedPlatformContractTemplates(prisma);
  const referenceDataCount = await seedCoreReferenceData(prisma);
  const permissionBootstrapService = new PermissionBootstrapService(
    prisma as never,
  );
  let workforceReferenceCount = 0;
  for (const tenant of tenants) {
    await permissionBootstrapService.bootstrapTenantRbac(tenant.id);
    await seedProjectRoles(prisma, tenant.id);
    workforceReferenceCount += await seedTenantWorkforceReferenceData(
      prisma,
      tenant,
    );
  }

  if (tenants.length === 0) {
    console.warn(
      'No tenants found. Skipping tenant-scoped email templates, preferences, and notification settings.',
    );
  }

  const templateCount = await seedTenantEmailTemplates(prisma, tenants);
  const preferenceCount = await seedTenantNotificationPreferences(
    prisma,
    tenants,
  );
  const settingCount = await seedTenantNotificationSettings(prisma, tenants);
  const sessionPolicyCount = await seedTenantSessionPolicyDefaults(
    prisma,
    tenants,
  );
  const inAppTemplateCount = await seedTenantInAppNotificationTemplates(
    prisma,
    tenants,
  );
  const ruleCount = await seedTenantNotificationRules(prisma, tenants);
  const providerCount = await seedTenantConsoleProviders(prisma, tenants);
  const leaveTypeCount = await seedTenantLeaveTypes(prisma, tenants);
  const approvalMatrixRepairs = await repairUnroutableDefaultApprovalMatrices(
    prisma,
    tenants,
  );
  const approvalMatrixCount =
    (await seedTenantDefaultApprovalMatrices(prisma, tenants)) +
    approvalMatrixRepairs;
  const metadataCount = await seedTenantDefaultSolutions(prisma, tenants);

  await verifyRequiredSeedData(prisma, tenants);

  console.log(
    `Commercial catalogue: ${commercial.plansCreated} plan(s) created, ` +
      `${commercial.plansUpdated} reconciled, ${commercial.plansRetired} retired, ` +
      `${commercial.plansWithdrawn} withdrawn from sale; ` +
      `${commercial.marketsCreated} market(s) created; ` +
      `${commercial.pricesCreated} price(s) created, ` +
      `${commercial.pricesSuperseded} superseded, ` +
      `${commercial.pricesRetired} retired as uncatalogued, ` +
      `${commercial.pricesSkippedExisting} already on catalogue terms, ` +
      `${commercial.pricesSkippedRace} lost a concurrent race.`,
  );
  console.log(`Core reference data created/updated: ${referenceDataCount}`);
  console.log(
    `Tenant workforce reference data created/updated: ${workforceReferenceCount}`,
  );
  console.log(`Email templates created/updated: ${templateCount}`);
  console.log(`Notification preferences created/updated: ${preferenceCount}`);
  console.log(`Notification settings created/updated: ${settingCount}`);
  console.log(`Session policy defaults created/updated: ${sessionPolicyCount}`);
  console.log(
    `In-app notification templates created/updated: ${inAppTemplateCount}`,
  );
  console.log(`Notification rules created/updated: ${ruleCount}`);
  console.log(`Console providers created/updated: ${providerCount}`);
  console.log(`Leave types created/updated: ${leaveTypeCount}`);
  console.log(`Default approval matrices created: ${approvalMatrixCount}`);
  console.log(`Default solution metadata components synced: ${metadataCount}`);
  console.log('Config seed completed successfully.');
}

async function seedPlatformOperationalSettings(client: PrismaClient) {
  const settings: Record<string, Record<string, unknown>> = {
    'contract-settings': {
      signatureExpiryDays: 14,
      allowedSignatureMethods: ['TYPED', 'DRAWN', 'UPLOADED'],
      requireCommercialApproval: true,
      requireLegalApproval: true,
      renewalReminderDays: 90,
      consentText:
        'I agree to sign this document electronically and understand that my electronic signature is legally binding.',
      /*
       * Standing agreement terms resolved into contract placeholders. Values
       * that depend on the actual deployment or signing officer are left blank
       * for the platform owner to complete under Settings / Agreements.
       */
      authorizedSignerName: '',
      authorizedSignerTitle: 'Authorized Signatory',
      defaultInitialTerm: '12 months',
      defaultRenewalTerm: '12 months',
      defaultLiabilityCap:
        'Fees paid for the affected service in the preceding 12 months',
      defaultCurePeriodDays: 30,
      defaultDataRetentionDays: 90,
      defaultDataExportPeriodDays: 30,
      defaultSupportTier: 'Standard',
      defaultSupportHours: 'Business days, 09:00-18:00',
      defaultSupportChannels: 'Email and in-app support portal',
      defaultUptimeTarget: 99.5,
      defaultBackupFrequency: 'Daily',
      defaultBackupRetention: '30 days',
      defaultRecoveryPointObjective: '24 hours',
      defaultRecoveryTimeObjective: '8 hours',
      hostingApplicationProvider: '',
      hostingDatabaseProvider: '',
      hostingEmailProvider: '',
      hostingApplicationRegion: '',
      hostingDatabaseRegion: '',
    },
    'partner-settings': {
      requireSignedAgreementForActivation: true,
      agreementRequiredForOnboarding: true,
      requiredAgreementTypes: ['MASTER_PARTNER_AGREEMENT'],
      onboardingLinkExpiryDays: 14,
      requireTaxInformation: true,
      requireBankInformation: true,
      leadSubmissionRequiresApproval: true,
      defaultCommissionRate: 10,
      allowPartnerCampaignLinks: true,
      maximumActiveReferralLinks: 10,
    },
    'customer-settings': {
      requireSignedAgreementBeforeProvisioning: true,
      agreementRequiredForLeadConversion: true,
      contractRequiredForTenantActivation: true,
      requiredAgreementTypes: ['SUBSCRIPTION_AGREEMENT'],
      requirePaymentBeforeProvisioning: true,
      createSubscriptionDuringProvisioning: true,
      activationRequiresImplementationKickoff: false,
    },
    'support-settings': {
      casePrefix: 'CASE',
      s1ResponseHours: 1,
      s1ResolutionHours: 4,
      s2ResponseHours: 4,
      s2ResolutionHours: 12,
      s3ResponseHours: 8,
      s3ResolutionHours: 48,
      s4ResponseHours: 24,
      s4ResolutionHours: 120,
      closureConfirmationRequired: false,
    },
    'module-settings': {
      personalViewsEnabled: true,
      sharedViewsEnabled: true,
      defaultPageSize: 25,
      exportEnabled: true,
    },
    'communication-settings': {
      partnerInquiryAcknowledgement: true,
      partnerOnboardingNotifications: true,
      signatureReminders: true,
      supportCustomerUpdates: true,
    },
  };
  /*
   * Re-seeding introduces newly shipped keys without discarding what a platform
   * owner configured, so operational settings survive every deployment.
   */
  for (const [key, value] of Object.entries(settings)) {
    const existing = await client.platformSetting.findUnique({
      where: { key },
    });
    const stored =
      existing?.value &&
      typeof existing.value === 'object' &&
      !Array.isArray(existing.value)
        ? (existing.value as Record<string, unknown>)
        : {};
    const merged = { ...value, ...stored } as Prisma.InputJsonValue;
    await client.platformSetting.upsert({
      where: { key },
      create: { key, value: merged },
      update: { value: merged },
    });
  }
}

/*
 * Platform number sequences (ADR-0027). The migration that introduced
 * `PlatformNumberSequence` already inserts the `partner` row; this exists so a
 * database that somehow lacks it — a restore, a hand-cleaned table — still
 * comes up able to create partners.
 *
 * Create-only, never update. seed:config runs on every deployment, and both
 * the format (edited under Admin Settings -> Numbering) and `nextValue` (which
 * only ever rises as numbers are issued) belong to the running platform. An
 * upsert that wrote either would reset an operator's format on every deploy,
 * or worse, rewind the counter and reissue numbers partners already carry.
 *
 * When the row is absent, numbering continues after the highest `PART-<n>`
 * already on a partner rather than at 1, for the same reason.
 */
export const PLATFORM_NUMBER_SEQUENCE_DEFAULTS = [
  {
    key: 'partner',
    label: 'Partner number',
    prefix: 'PART-',
    padding: 6,
    issuedPattern: '^PART-([0-9]+)$',
  },
] as const;

/*
 * The four values the support-case team picker has always offered, as real
 * teams so the assignment-team lookup and the picker agree. Create-only: an
 * operator who renamed, archived or re-categorised one has made a decision that
 * a redeploy must not undo, so an existing row (matched case-insensitively) is
 * left exactly as it is.
 */
const DEFAULT_PLATFORM_TEAMS = [
  { name: 'Customer Support', sortOrder: 10 },
  { name: 'Engineering', sortOrder: 20 },
  { name: 'Billing', sortOrder: 30 },
  { name: 'Platform Operations', sortOrder: 40 },
] as const;

async function seedPlatformTeams(client: PrismaClient) {
  for (const team of DEFAULT_PLATFORM_TEAMS) {
    const existing = await client.platformTeam.findFirst({
      where: { name: { equals: team.name, mode: 'insensitive' } },
      select: { id: true },
    });
    if (existing) continue;
    await client.platformTeam.create({
      data: { name: team.name, category: 'SUPPORT', sortOrder: team.sortOrder },
    });
  }
}

async function seedPlatformNumberSequences(client: PrismaClient) {
  for (const sequence of PLATFORM_NUMBER_SEQUENCE_DEFAULTS) {
    const existing = await client.platformNumberSequence.findUnique({
      where: { key: sequence.key },
      select: { id: true },
    });
    if (existing) continue;

    const [highest] = await client.$queryRaw<Array<{ value: number | null }>>`
      SELECT MAX(substring("partnerNumber" FROM ${sequence.issuedPattern})::INTEGER) AS value
      FROM "Partner"
      WHERE "partnerNumber" ~ ${sequence.issuedPattern}
    `;
    const nextValue = Number(highest?.value ?? 0) + 1;

    // createMany + skipDuplicates keeps a concurrent seed run from failing on
    // the unique key; whichever run lands first wins and neither updates.
    await client.platformNumberSequence.createMany({
      data: [
        {
          key: sequence.key,
          label: sequence.label,
          prefix: sequence.prefix,
          padding: sequence.padding,
          nextValue,
        },
      ],
      skipDuplicates: true,
    });
  }
}

/*
 * The two governing documents of the customer lifecycle. Written against the
 * canonical placeholder namespace so both resolve from a lead before
 * conversion (agreement) and from customer/onboarding/tenant after it (order).
 */
const SAAS_SUBSCRIPTION_AGREEMENT_HTML = [
  '<h1>DijiPeople SaaS Subscription &amp; Services Agreement</h1>',
  '<p>Agreement {{contract.number}} &mdash; {{contract.title}}</p>',
  '<p>Effective {{contract.effectiveDate}} until {{contract.expiryDate}}. All amounts are stated in {{contract.currency}}.</p>',
  '<h2>1. Parties</h2>',
  '<p><strong>Provider:</strong> {{platform.legalName}} ({{platform.name}}), {{platform.address}}.</p>',
  '<p><strong>Customer:</strong> {{customer.legalName}} trading as {{customer.companyName}}, registration number {{customer.registrationNumber}}, tax registration {{customer.taxId}}, registered at {{customer.address}}, {{customer.country}}.</p>',
  '<h2>2. Contacts</h2>',
  '<p>Customer contact: {{customer.contact.fullName}}, {{customer.contact.email}}, {{customer.contact.phone}}.</p>',
  '<p>Authorized signatory: {{customer.primarySigner.name}}, {{customer.primarySigner.title}}, {{customer.primarySigner.email}}.</p>',
  '<h2>3. Subscription and commercial terms</h2>',
  '<p>Plan: {{commercial.planName}} for {{commercial.licensedUsers}} licensed users at {{commercial.agreedPrice}} per {{commercial.billingCycle}} billing period.</p>',
  '<p>Subscription term: {{commercial.subscriptionTerm}}. Payment terms: {{contract.paymentTerms}}.</p>',
  '<h2>4. Term, renewal and termination</h2>',
  '<p>Renewal notice period: {{contract.renewalNoticeDays}} days. Termination notice period: {{contract.terminationNoticeDays}} days.</p>',
  '<h2>5. Governing law</h2>',
  '<p>This agreement is governed by {{contract.governingLaw}} and subject to the exclusive jurisdiction of {{contract.jurisdiction}}.</p>',
  '<h2>6. Signatures</h2>',
  '<p data-document-role="platform-signature">For {{platform.legalName}}: {{platform.authorizedSigner.name}}, {{platform.authorizedSigner.title}}</p>',
  '<p data-document-role="platform-signature">{{signature.platform.name}} &mdash; {{signature.platform.date}}</p>',
  '<p>For {{customer.legalName}}: {{customer.primarySigner.name}}, {{customer.primarySigner.title}}</p>',
  '<p>{{signature.counterparty.name}} &mdash; {{signature.counterparty.date}}</p>',
].join('');

const TENANT_SERVICE_ORDER_HTML = [
  '<h1>DijiPeople Tenant Provisioning &amp; Service Order</h1>',
  '<p>Service order {{contract.number}} issued under master agreement {{serviceOrder.masterAgreementNumber}}.</p>',
  /*
   * The country is *not* repeated here. `customer.address` is assembled from
   * addressLine1, addressLine2, city, stateProvince and country, so the old
   * line printed 'Dammam, Saudi Arabia, Saudi Arabia' on every real service
   * order — not only in the preview.
   */
  '<p>Customer: {{customer.legalName}} ({{customer.companyName}}), {{customer.address}}.</p>',
  '<h2>1. Tenant</h2>',
  '<p>Tenant {{tenant.name}} ({{tenant.id}}), accessible at {{tenant.url}} in the {{tenant.environment}} environment.</p>',
  '<p>Configuration: country {{tenant.country}}, time zone {{tenant.timeZone}}, language {{tenant.language}}, currency {{tenant.currency}}.</p>',
  '<p>Initial administrator: {{tenant.admin.name}}, {{tenant.admin.email}}, {{tenant.admin.phone}}.</p>',
  '<h2>2. Enabled modules</h2>',
  '<p>{{tenant.modules}}</p>',
  '<h2>3. Implementation</h2>',
  '<p>Scope: {{implementation.scope}}</p>',
  '<p>Target go-live: {{implementation.targetGoLiveDate}}. Data migration required: {{implementation.dataMigrationRequired}}.</p>',
  '<p>Source system: {{implementation.sourceSystem}}. Estimated records: {{implementation.estimatedRecords}}. Method: {{implementation.migrationMethod}}.</p>',
  '<h2>4. Integrations</h2>',
  '<p>{{integration.items}}</p>',
  '<h2>5. Hosting</h2>',
  '<p>Application: {{hosting.applicationProvider}} ({{hosting.applicationRegion}}). Database: {{hosting.databaseProvider}} ({{hosting.databaseRegion}}). Email: {{hosting.emailProvider}}.</p>',
  '<h2>6. Support and service levels</h2>',
  '<p>Support tier {{sla.supportTier}}, {{sla.supportHours}}, via {{sla.supportChannels}}. Uptime target {{sla.uptimeTarget}}.</p>',
  '<h2>7. Billing</h2>',
  '<p>Billing starts {{commercial.billingStartDate}} on {{commercial.billingStartTrigger}}.</p>',
  '<h2>8. Signatures</h2>',
  '<p data-document-role="platform-signature">{{signature.platform.name}} &mdash; {{signature.platform.date}}</p>',
  '<p>{{signature.counterparty.name}} &mdash; {{signature.counterparty.date}}</p>',
].join('');

/*
 * QA agreements DEFECT-3. Seven of the nine system templates had no signature
 * block, so a fully executed agreement's visible body showed no signature at
 * all — the evidence existed only in the appendix. Every system template now
 * ends with one: the platform and the counterparty, each with its mark and
 * its date, named by a placeholder the template's own type can resolve
 * (ADR-0020; `contract-templates.seed.spec.ts` runs the context validator over
 * every entry, so a future template out of context fails there).
 *
 * `signature.*` is filled from each signer's evidence when the executed copy
 * is rendered, never before.
 */
function signatureBlock(counterpartyName: string) {
  return [
    '<h2>Signatures</h2>',
    // Marked so it is left out when DijiPeople does not sign (owner decision, TASK-0032).
    '<p data-document-role="platform-signature">For {{platform.legalName}}: {{signature.platform.name}} &mdash; {{signature.platform.date}}</p>',
    `<p>For ${counterpartyName}: {{signature.counterparty.name}} &mdash; {{signature.counterparty.date}}</p>`,
  ].join('');
}

/*
 * Exported for `contract-templates.seed.spec.ts`. Version 1 of each is
 * refreshed on every seed (see the upsert below); an operator's edit is a new
 * version and is never touched.
 */
export const PLATFORM_CONTRACT_TEMPLATES = [
  {
    key: 'PARTNER_REFERRAL_STANDARD',
    name: 'Standard Partner Agreement',
    contractType: 'MASTER_PARTNER_AGREEMENT' as const,
    title: 'Standard Partner Agreement',
    contentHtml:
      '<h1>Standard Partner Agreement</h1><p>This agreement is between {{platform.legalName}} and {{partner.name}}.</p><h2>Commercial terms</h2><p>The referral commission is {{partner.commissionPercentage}} and will be reported in {{contract.currency}}.</p><p>Effective date: {{contract.effectiveDate}}</p>' +
      signatureBlock('{{partner.name}}'),
  },
  {
    key: 'CUSTOMER_SERVICE_STANDARD',
    name: 'DijiPeople SaaS Subscription & Services Agreement',
    contractType: 'SUBSCRIPTION_AGREEMENT' as const,
    title: 'DijiPeople SaaS Subscription & Services Agreement',
    contentHtml: SAAS_SUBSCRIPTION_AGREEMENT_HTML,
  },
  {
    key: 'TENANT_PROVISIONING_SERVICE_ORDER',
    name: 'DijiPeople Tenant Provisioning & Service Order',
    contractType: 'SERVICE_AGREEMENT' as const,
    title: 'DijiPeople Tenant Provisioning & Service Order',
    contentHtml: TENANT_SERVICE_ORDER_HTML,
  },
  {
    key: 'PARTNER_COMPANY_STANDARD',
    name: 'Company Partner Agreement',
    contractType: 'MASTER_PARTNER_AGREEMENT' as const,
    title: 'Company Partner Agreement',
    contentHtml:
      '<h1>Company Partner Agreement</h1><p>{{platform.legalName}} and {{partner.legalName}} agree to the referral and delivery terms in this agreement.</p>' +
      signatureBlock('{{partner.legalName}}'),
  },
  {
    key: 'PARTNER_INDIVIDUAL_STANDARD',
    name: 'Individual Partner Agreement',
    contractType: 'PARTNER_AGREEMENT' as const,
    title: 'Individual Partner Agreement',
    contentHtml:
      '<h1>Individual Partner Agreement</h1><p>{{platform.legalName}} and {{partner.name}} agree to the terms in this agreement.</p>' +
      signatureBlock('{{partner.name}}'),
  },
  {
    key: 'CUSTOMER_ENTERPRISE_STANDARD',
    name: 'Enterprise Customer Agreement',
    contractType: 'MASTER_SERVICES_AGREEMENT' as const,
    title: 'Enterprise Customer Agreement',
    contentHtml:
      '<h1>Enterprise Customer Agreement</h1><p>This agreement is between {{platform.legalName}} and {{customer.legalName}}.</p><p>Effective date: {{contract.effectiveDate}}</p>' +
      signatureBlock('{{customer.legalName}}'),
  },
  {
    key: 'NDA_STANDARD',
    name: 'NDA',
    contractType: 'NDA' as const,
    title: 'Mutual Non-Disclosure Agreement',
    contentHtml:
      '<h1>Mutual Non-Disclosure Agreement</h1><p>{{platform.legalName}} and {{counterparty.name}} agree to protect confidential information.</p>' +
      signatureBlock('{{counterparty.name}}'),
  },
  {
    key: 'DATA_PROCESSING_STANDARD',
    name: 'Data Processing Agreement',
    contractType: 'DATA_PROCESSING_AGREEMENT' as const,
    title: 'Data Processing Agreement',
    contentHtml:
      '<h1>Data Processing Agreement</h1><p>This DPA supplements the agreement between {{platform.legalName}} and {{customer.legalName}}.</p>' +
      signatureBlock('{{customer.legalName}}'),
  },
  {
    key: 'REFERRAL_ADDENDUM_STANDARD',
    name: 'Referral Addendum',
    contractType: 'REFERRAL_ADDENDUM' as const,
    title: 'Referral Addendum',
    contentHtml:
      '<h1>Referral Addendum</h1><p>This addendum records referral terms for {{partner.name}}.</p>' +
      signatureBlock('{{partner.name}}'),
  },
];

export async function seedPlatformContractTemplates(client: PrismaClient) {
  for (const item of PLATFORM_CONTRACT_TEMPLATES) {
    const lifecycleGatePurpose = item.contractType.includes('PARTNER')
      ? 'PARTNER_ONBOARDING'
      : item.contractType === 'SUBSCRIPTION_AGREEMENT'
        ? 'LEAD_TO_CUSTOMER'
        : item.key === 'TENANT_PROVISIONING_SERVICE_ORDER'
          ? 'TENANT_PROVISIONING'
          : null;
    const template = await client.contractTemplate.upsert({
      where: {
        key_contractType: {
          key: item.key,
          contractType: item.contractType,
        },
      },
      create: {
        key: item.key,
        name: item.name,
        contractType: item.contractType,
        description: 'System-maintained enterprise agreement template.',
        lifecycleGatePurpose,
        documentMode: 'EDITOR',
        signingMode: 'MIXED',
      },
      update: { name: item.name, isActive: true, lifecycleGatePurpose },
    });
    const latest = await client.contractTemplateVersion.findFirst({
      where: { templateId: template.id },
      orderBy: { version: 'desc' },
      select: {
        version: true,
        title: true,
        contentHtml: true,
        createdById: true,
      },
    });
    const plan = planSystemContractTemplateWrite(latest, item);
    if (plan.action === 'none' || plan.action === 'keep-operator-version')
      continue;
    const data = {
      templateId: template.id,
      version: plan.version,
      title: item.title,
      contentHtml: item.contentHtml,
      contentText: item.contentHtml.replace(/<[^>]+>/g, ' '),
      placeholders: [...item.contentHtml.matchAll(/\{\{([^}]+)\}\}/g)].map(
        (match) => ({ key: match[1] }),
      ) as Prisma.InputJsonValue,
      isPublished: true,
      publishedAt: new Date(),
      changeSummary:
        plan.action === 'create-first'
          ? 'Initial enterprise template version.'
          : 'System template update published by seed:config.',
      fieldDefinitions: [
        { key: 'effectiveDate', type: 'DATE', required: false },
        { key: 'signature', type: 'SIGNATURE', required: true },
      ] as Prisma.InputJsonValue,
      partyDefinitions: [
        { partyType: 'PLATFORM', role: 'PROVIDER', signingOrder: 1 },
        {
          partyType: 'EXTERNAL_ORGANIZATION',
          role: 'AUTHORIZED_SIGNATORY',
          signingOrder: 2,
        },
      ] as Prisma.InputJsonValue,
      signingConfig: {
        mode: 'MIXED',
        requiredSignatures: true,
      } as Prisma.InputJsonValue,
      lifecycleGatePurpose,
    };
    // Publish the new version exactly as an operator edit does: the one
    // published version is the one new agreements are drafted from.
    await client.$transaction([
      client.contractTemplateVersion.updateMany({
        where: { templateId: template.id, isPublished: true },
        data: { isPublished: false, publishedAt: null },
      }),
      client.contractTemplateVersion.create({ data }),
    ]);
  }
}

/**
 * ADR-0023 (ITEM-0207). How `seed:config` writes a system agreement template.
 *
 * It used to rewrite version 1 in place on every deploy, so a template's
 * history no longer showed what earlier agreements had been drafted from. Now
 * a seeded change is published as a new version, and every version already
 * written is left exactly as it was:
 *
 * - no version yet → create version 1;
 * - the latest version already carries the seeded title and content → nothing;
 * - the latest version is the seed's own (no `createdById`) and differs →
 *   publish the next version;
 * - the latest version was written by an operator → keep it. An operator's
 *   edit of a system template is a deliberate override, and a deploy must not
 *   silently supersede it.
 *
 * Exported for `seed-config-template-versions.spec.ts`.
 */
export function planSystemContractTemplateWrite(
  latest: {
    version: number;
    title: string;
    contentHtml: string;
    createdById: string | null;
  } | null,
  seeded: { title: string; contentHtml: string },
):
  | { action: 'create-first'; version: 1 }
  | { action: 'publish-next'; version: number }
  | { action: 'none' }
  | { action: 'keep-operator-version' } {
  if (!latest) return { action: 'create-first', version: 1 };
  if (latest.createdById) return { action: 'keep-operator-version' };
  if (
    latest.contentHtml === seeded.contentHtml &&
    latest.title === seeded.title
  )
    return { action: 'none' };
  return { action: 'publish-next', version: latest.version + 1 };
}

/*
 * BUG-3500 / ADR-0015. System email templates, refreshed on every deploy.
 *
 * This used to be a plain upsert whose update branch rewrote body and status on
 * every run, which is how placeholder copy kept coming back ACTIVE however
 * often a row was corrected by hand. It now writes only what
 * `planSystemTemplateWrite` allows: a missing row is created, and an existing
 * row is refreshed only while it is still an untouched system default. Tenant
 * templates live at the tenant's own scope key and are never read here.
 */
async function seedSystemEmailTemplates(client: PrismaClient) {
  let created = 0;
  let refreshed = 0;
  let untouched = 0;

  for (const template of SYSTEM_EMAIL_TEMPLATES) {
    const where = {
      scopeKey_templateKey: {
        scopeKey: template.scopeKey,
        templateKey: template.templateKey,
      },
    };
    const existing = await client.emailTemplate.findUnique({
      where,
      select: { tenantId: true, isSystem: true, updatedBy: true },
    });
    const content = {
      eventCode: template.eventCode,
      name: template.name,
      description: template.description,
      subjectTemplate: template.subjectTemplate,
      htmlTemplate: template.htmlTemplate,
      textTemplate: template.textTemplate,
      availableVariables:
        template.availableVariables as unknown as Prisma.InputJsonValue,
      status: template.status,
      isSystem: true,
    };

    const plan = planSystemTemplateWrite(existing);
    if (plan === 'create') {
      await client.emailTemplate.create({
        data: {
          tenantId: null,
          scopeKey: template.scopeKey,
          templateKey: template.templateKey,
          version: template.version,
          ...content,
        },
      });
      created += 1;
    } else if (plan === 'update') {
      await client.emailTemplate.update({ where, data: content });
      refreshed += 1;
    } else {
      untouched += 1;
      console.warn(
        `System email template ${template.templateKey} was left unchanged: the row is not an untouched system default.`,
      );
    }
  }

  console.log(
    `System email templates: ${created} created, ${refreshed} refreshed, ${untouched} left unchanged.`,
  );

  await verifySystemEmailTemplates(client);
}

/*
 * ADR-0015 agent rule: never ship an ACTIVE template whose body is placeholder
 * text, and a seed check must fail on it. A system row fails the deploy. A
 * tenant's own template is reported but never fails it or gets changed: a tenant
 * that cloned the old placeholder owns that copy, and blocking every release on
 * one tenant's content would be worse than the warning.
 */
async function verifySystemEmailTemplates(client: PrismaClient) {
  const activeTemplates = await client.emailTemplate.findMany({
    where: { status: EmailTemplateStatus.ACTIVE },
    select: {
      tenantId: true,
      scopeKey: true,
      templateKey: true,
      description: true,
      subjectTemplate: true,
      htmlTemplate: true,
      textTemplate: true,
    },
  });

  const withPlaceholderCopy = activeTemplates.filter((row) =>
    [
      row.description,
      row.subjectTemplate,
      row.htmlTemplate,
      row.textTemplate,
    ].some((value) => containsPlaceholderCopy(value)),
  );

  for (const row of withPlaceholderCopy.filter((item) => item.tenantId)) {
    console.warn(
      `Tenant email template ${row.templateKey} (${row.scopeKey}) is ACTIVE with placeholder wording. It belongs to the tenant and was not changed.`,
    );
  }

  const systemRows = withPlaceholderCopy.filter((item) => !item.tenantId);
  if (systemRows.length > 0) {
    throw new Error(
      `Seed verification failed: ACTIVE system email templates contain placeholder wording: ${systemRows
        .map((row) => row.templateKey)
        .join(', ')}.`,
    );
  }
}

export async function seedCoreReferenceData(client: PrismaClient) {
  let count = 0;

  for (const [index, documentType] of DEFAULT_DOCUMENT_TYPES.entries()) {
    await upsertGlobalDocumentType(client, {
      ...documentType,
      sortOrder: index * 10,
    });
    count += 1;
  }

  for (const [index, category] of DEFAULT_DOCUMENT_CATEGORIES.entries()) {
    await upsertGlobalDocumentCategory(client, {
      ...category,
      sortOrder: index * 10,
    });
    count += 1;
  }

  for (const [index, relationType] of DEFAULT_RELATION_TYPES.entries()) {
    await upsertGlobalRelationType(client, {
      ...relationType,
      sortOrder: index * 10,
    });
    count += 1;
  }

  for (const country of DEFAULT_COUNTRIES) {
    await client.country.upsert({
      where: { code: country.code },
      create: country,
      update: {
        name: country.name,
        sortOrder: country.sortOrder,
        isActive: true,
      },
    });
    count += 1;
  }

  const countries = await client.country.findMany({
    where: { code: { in: DEFAULT_COUNTRIES.map((country) => country.code) } },
    select: { id: true, code: true },
  });
  const countryIdByCode = new Map(
    countries.map((country) => [country.code, country.id]),
  );

  for (const state of DEFAULT_STATES) {
    const countryId = countryIdByCode.get(state.countryCode);
    if (!countryId) {
      throw new Error(
        `Cannot seed state ${state.code}; country ${state.countryCode} is missing.`,
      );
    }

    await client.stateProvince.upsert({
      where: {
        countryId_code: {
          countryId,
          code: state.code,
        },
      },
      create: {
        countryId,
        code: state.code,
        name: state.name,
        sortOrder: state.sortOrder,
      },
      update: {
        name: state.name,
        sortOrder: state.sortOrder,
        isActive: true,
      },
    });
    count += 1;
  }

  const states = await client.stateProvince.findMany({
    where: {
      countryId: { in: [...countryIdByCode.values()] },
    },
    select: {
      id: true,
      code: true,
      country: { select: { code: true } },
      countryId: true,
    },
  });
  const stateByCountryAndCode = new Map(
    states.map((state) => [
      `${state.country.code}:${state.code}`,
      { id: state.id, countryId: state.countryId },
    ]),
  );

  for (const city of DEFAULT_CITIES) {
    const state = stateByCountryAndCode.get(
      `${city.countryCode}:${city.stateCode}`,
    );
    if (!state) {
      throw new Error(
        `Cannot seed city ${city.name}; state ${city.countryCode}/${city.stateCode} is missing.`,
      );
    }

    await client.city.upsert({
      where: {
        countryId_stateProvinceId_name: {
          countryId: state.countryId,
          stateProvinceId: state.id,
          name: city.name,
        },
      },
      create: {
        countryId: state.countryId,
        stateProvinceId: state.id,
        name: city.name,
        sortOrder: city.sortOrder,
      },
      update: {
        sortOrder: city.sortOrder,
        isActive: true,
      },
    });
    count += 1;
  }

  await dedupeGlobalDocumentTypes(client);
  await dedupeGlobalDocumentCategories(client);
  await dedupeGlobalRelationTypes(client);

  return count;
}

async function upsertGlobalDocumentType(
  client: PrismaClient,
  documentType: { key: string; name: string; sortOrder: number },
) {
  const existing = await client.documentType.findFirst({
    where: { tenantId: null, key: documentType.key },
    select: { id: true },
  });

  if (existing) {
    await client.documentType.update({
      where: { id: existing.id },
      data: {
        name: documentType.name,
        sortOrder: documentType.sortOrder,
        isActive: true,
      },
    });
    return;
  }

  await client.documentType.create({
    data: {
      tenantId: null,
      key: documentType.key,
      name: documentType.name,
      sortOrder: documentType.sortOrder,
    },
  });
}

async function upsertGlobalDocumentCategory(
  client: PrismaClient,
  category: { code: string; name: string; sortOrder: number },
) {
  const existing = await client.documentCategory.findFirst({
    where: { tenantId: null, code: category.code },
    select: { id: true },
  });

  if (existing) {
    await client.documentCategory.update({
      where: { id: existing.id },
      data: {
        name: category.name,
        sortOrder: category.sortOrder,
        isActive: true,
      },
    });
    return;
  }

  await client.documentCategory.create({
    data: {
      tenantId: null,
      code: category.code,
      name: category.name,
      sortOrder: category.sortOrder,
    },
  });
}

async function upsertGlobalRelationType(
  client: PrismaClient,
  relationType: { key: string; name: string; sortOrder: number },
) {
  const existing = await client.relationType.findFirst({
    where: { tenantId: null, key: relationType.key },
    select: { id: true },
  });

  if (existing) {
    await client.relationType.update({
      where: { id: existing.id },
      data: {
        name: relationType.name,
        sortOrder: relationType.sortOrder,
        isActive: true,
      },
    });
    return;
  }

  await client.relationType.create({
    data: {
      tenantId: null,
      key: relationType.key,
      name: relationType.name,
      sortOrder: relationType.sortOrder,
    },
  });
}

async function dedupeGlobalDocumentTypes(client: PrismaClient) {
  for (const documentType of DEFAULT_DOCUMENT_TYPES) {
    const rows = await client.documentType.findMany({
      where: { tenantId: null, key: documentType.key },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    const [canonical, ...duplicates] = rows;
    if (!canonical || duplicates.length === 0) {
      continue;
    }

    const duplicateIds = duplicates.map((row) => row.id);
    await client.document.updateMany({
      where: { documentTypeId: { in: duplicateIds } },
      data: { documentTypeId: canonical.id },
    });
    await client.documentType.deleteMany({
      where: { id: { in: duplicateIds }, tenantId: null },
    });
  }
}

async function dedupeGlobalDocumentCategories(client: PrismaClient) {
  for (const category of DEFAULT_DOCUMENT_CATEGORIES) {
    const rows = await client.documentCategory.findMany({
      where: { tenantId: null, code: category.code },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    const [canonical, ...duplicates] = rows;
    if (!canonical || duplicates.length === 0) {
      continue;
    }

    const duplicateIds = duplicates.map((row) => row.id);
    await client.document.updateMany({
      where: { documentCategoryId: { in: duplicateIds } },
      data: { documentCategoryId: canonical.id },
    });
    await client.documentCategory.deleteMany({
      where: { id: { in: duplicateIds }, tenantId: null },
    });
  }
}

async function dedupeGlobalRelationTypes(client: PrismaClient) {
  for (const relationType of DEFAULT_RELATION_TYPES) {
    const rows = await client.relationType.findMany({
      where: { tenantId: null, key: relationType.key },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    const [canonical, ...duplicates] = rows;
    if (!canonical || duplicates.length === 0) {
      continue;
    }

    const duplicateIds = duplicates.map((row) => row.id);
    await client.employee.updateMany({
      where: { emergencyContactRelationTypeId: { in: duplicateIds } },
      data: { emergencyContactRelationTypeId: canonical.id },
    });
    await client.relationType.deleteMany({
      where: { id: { in: duplicateIds }, tenantId: null },
    });
  }
}

export async function seedProjectRoles(client: PrismaClient, tenantId: string) {
  const names = [
    'Developer',
    'QA',
    'BA',
    'PM',
    'Consultant',
    'Designer',
    'Support Engineer',
  ];
  for (const [index, name] of names.entries()) {
    const code = name.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    await client.projectRole.upsert({
      where: { tenantId_code: { tenantId, code } },
      create: { tenantId, name, code, sortOrder: index + 1 },
      /* DP-QA-039: tenant-owned once created; a deploy must not revert it. */
      update: {},
    });
  }
}

export async function seedTenantWorkforceReferenceData(
  client: PrismaClient,
  tenant: TenantSeedTarget,
) {
  let count = 0;

  /*
   * ITEM-0115 - the repository owner decided 2026-09-11 to stop seeding
   * these four departments, not to assign them a business unit. They carried
   * no `businessUnitId`, so they sat outside every tenant's business-unit
   * hierarchy and were invisible to any BUSINESS_UNIT-scoped role - an HR
   * manager scoped to a business unit never saw the department they were
   * meant to work in, and provisioning gave no explanation. Letting a tenant
   * create its own departments (inside a business unit, from the start) is
   * cheaper than inventing a default business unit for provisioning to
   * assign them to, which was the only alternative that kept seeding them.
   *
   * This runs from `seed:config` on every deploy, for every tenant
   * (`release:api`), so the upsert is removed rather than left disabled: a
   * "stop seeding" decision that still ran on every deploy would not be one.
   * Nothing here deletes the rows a tenant already has - `DEFAULT_DEPARTMENTS`
   * stays defined and is still read below to keep `defaultWorkScheduleId`
   * filled in on those existing rows, and `verifyRequiredSeedData` no longer
   * requires their presence (a freshly provisioned tenant has none).
   */

  for (const designation of DEFAULT_DESIGNATIONS) {
    await client.designation.upsert({
      where: {
        tenantId_name: { tenantId: tenant.id, name: designation.name },
      },
      create: {
        tenantId: tenant.id,
        name: designation.name,
        level: designation.level,
      },
      /* DP-QA-039: tenant-owned once created; a deploy must not revert it. */
      update: {},
    });
    count += 1;
  }

  for (const level of DEFAULT_EMPLOYEE_LEVELS) {
    await client.employeeLevel.upsert({
      where: {
        tenantId_code: { tenantId: tenant.id, code: level.code },
      },
      create: {
        tenantId: tenant.id,
        code: level.code,
        name: level.name,
        rank: level.rank,
      },
      /* DP-QA-039: tenant-owned once created; a deploy must not revert it. */
      update: {},
    });
    count += 1;
  }

  const defaultCalendar = await client.holidayCalendar.upsert({
    where: {
      tenantId_code: { tenantId: tenant.id, code: 'DEFAULT_CALENDAR' },
    },
    create: {
      tenantId: tenant.id,
      name: 'Default Holiday Calendar',
      code: 'DEFAULT_CALENDAR',
      timezone: 'Asia/Riyadh',
      countryCode: 'SA',
      weekendDays: [WorkWeekday.FRIDAY, WorkWeekday.SATURDAY],
      isDefault: true,
      status: 'ACTIVE',
    },
    /* DP-QA-039: tenant-owned once created; a deploy must not revert it. */
    update: {},
  });
  count += 1;

  const defaultSchedule = await client.workSchedule.upsert({
    where: {
      tenantId_code: { tenantId: tenant.id, code: 'STANDARD_WEEK' },
    },
    create: {
      tenantId: tenant.id,
      holidayCalendarId: defaultCalendar.id,
      name: 'Standard Sunday to Thursday',
      code: 'STANDARD_WEEK',
      timezone: 'Asia/Riyadh',
      workWeekModel: 'FIVE_DAY',
      weeklyWorkDays: [
        WorkWeekday.SUNDAY,
        WorkWeekday.MONDAY,
        WorkWeekday.TUESDAY,
        WorkWeekday.WEDNESDAY,
        WorkWeekday.THURSDAY,
      ],
      standardStartTime: '09:00',
      standardEndTime: '17:00',
      standardHoursPerWeek: new Prisma.Decimal(40),
      isDefault: true,
      isActive: true,
      status: 'ACTIVE',
    },
    /* DP-QA-039: tenant-owned once created; a deploy must not revert it. */
    update: {},
  });
  count += 1;

  const dayShift = await client.shiftTemplate.upsert({
    where: {
      tenantId_code: { tenantId: tenant.id, code: 'DAY' },
    },
    create: {
      tenantId: tenant.id,
      workScheduleId: defaultSchedule.id,
      name: 'Day Shift',
      code: 'DAY',
      timezone: 'Asia/Riyadh',
      startTime: '09:00',
      endTime: '17:00',
      breakMinutes: 60,
      expectedHours: new Prisma.Decimal(8),
      lateGraceMinutes: 10,
      earlyExitGraceMinutes: 10,
      isNightShift: false,
      isActive: true,
      status: 'ACTIVE',
    },
    /* DP-QA-039: tenant-owned once created; a deploy must not revert it. */
    update: {},
  });
  count += 1;

  for (const [index, dayOfWeek] of [
    WorkWeekday.SUNDAY,
    WorkWeekday.MONDAY,
    WorkWeekday.TUESDAY,
    WorkWeekday.WEDNESDAY,
    WorkWeekday.THURSDAY,
  ].entries()) {
    const existingDay = await client.workScheduleDay.findFirst({
      where: {
        workScheduleId: defaultSchedule.id,
        dayOfWeek,
        rotationWeek: null,
      },
      select: { id: true },
    });
    const data = {
      shiftTemplateId: dayShift.id,
      isWorkingDay: true,
      startTime: '09:00',
      endTime: '17:00',
      breakMinutes: 60,
      expectedHours: new Prisma.Decimal(8),
      sortOrder: index * 10,
    };

    if (existingDay) {
      await client.workScheduleDay.update({
        where: { id: existingDay.id },
        data,
      });
    } else {
      await client.workScheduleDay.create({
        data: {
          tenantId: tenant.id,
          workScheduleId: defaultSchedule.id,
          dayOfWeek,
          ...data,
        },
      });
    }
    count += 1;
  }

  await client.location.upsert({
    where: { tenantId_code: { tenantId: tenant.id, code: 'HQ' } },
    create: {
      tenantId: tenant.id,
      code: 'HQ',
      name: 'Head Office',
      addressLine1: 'King Fahd Road',
      city: 'Riyadh',
      state: 'Riyadh',
      country: 'Saudi Arabia',
      timezone: 'Asia/Riyadh',
      latitude: 24.7136,
      longitude: 46.6753,
      allowedRadiusMeters: 250,
      defaultWorkScheduleId: defaultSchedule.id,
      holidayCalendarId: defaultCalendar.id,
    },
    /* DP-QA-039: tenant-owned once created; a deploy must not revert it. */
    update: {},
  });
  count += 1;

  await client.department.updateMany({
    where: {
      tenantId: tenant.id,
      code: { in: DEFAULT_DEPARTMENTS.map((department) => department.code) },
      defaultWorkScheduleId: null,
    },
    data: { defaultWorkScheduleId: defaultSchedule.id },
  });

  return count;
}

export async function seedTenantDefaultSolutions(
  client: PrismaClient,
  tenants: TenantSeedTarget[],
) {
  let componentCount = 0;
  for (const tenant of tenants) {
    const solution = await client.customizationSolution.upsert({
      where: {
        tenantId_solutionKey: {
          tenantId: tenant.id,
          solutionKey: 'default',
        },
      },
      create: {
        tenantId: tenant.id,
        solutionKey: 'default',
        displayName: 'DijiPeople Core',
        description:
          'Built-in tenant solution containing all system and custom metadata components.',
        scope: 'tenant',
        isDefault: true,
        isSystem: true,
        isManaged: false,
        isActive: true,
      },
      update: {
        displayName: 'DijiPeople Core',
        isDefault: true,
        isSystem: true,
        isActive: true,
      },
    });

    const hiddenSystemTables = await client.customizationTable.findMany({
      where: {
        tenantId: tenant.id,
        isSystem: true,
        tableKey: { notIn: [...SYSTEM_CUSTOMIZATION_TABLE_KEYS] },
      },
      select: { id: true },
    });
    const hiddenSystemTableIds = hiddenSystemTables.map((table) => table.id);
    await client.customizationTable.updateMany({
      where: {
        tenantId: tenant.id,
        isSystem: true,
        tableKey: { notIn: [...SYSTEM_CUSTOMIZATION_TABLE_KEYS] },
      },
      data: {
        isVisibleInCustomization: false,
        isValidForAdvancedFind: false,
        isValidForFormDesigner: false,
        isValidForViewDesigner: false,
        isActive: false,
      },
    });
    if (hiddenSystemTableIds.length > 0) {
      await Promise.all([
        client.customizationColumn.updateMany({
          where: {
            tenantId: tenant.id,
            tableId: { in: hiddenSystemTableIds },
            isSystem: true,
          },
          data: {
            isVisible: false,
            isVisibleInCustomization: false,
            isValidForFormDesigner: false,
            isValidForViewDesigner: false,
            isActive: false,
          },
        }),
        client.customizationForm.updateMany({
          where: {
            tenantId: tenant.id,
            tableId: { in: hiddenSystemTableIds },
            isSystem: true,
          },
          data: { isActive: false },
        }),
        client.customizationView.updateMany({
          where: {
            tenantId: tenant.id,
            tableId: { in: hiddenSystemTableIds },
            isSystem: true,
          },
          data: { isHidden: true },
        }),
      ]);
    }

    for (const definition of SYSTEM_CUSTOMIZATION_TABLES) {
      const table = await client.customizationTable.upsert({
        where: {
          tenantId_tableKey: {
            tenantId: tenant.id,
            tableKey: definition.tableKey,
          },
        },
        create: {
          tenantId: tenant.id,
          tableKey: definition.tableKey,
          systemName: definition.systemName,
          displayName: definition.displayName,
          pluralDisplayName: definition.pluralName,
          description: definition.description,
          icon: definition.icon,
          moduleKey: definition.moduleKey,
          ownershipType: definition.ownershipType,
          displayOrder: definition.displayOrder,
          isSystem: true,
          isCustom: false,
          isCustomizable: definition.isCustomizable,
          isVisibleInCustomization: definition.isVisibleInCustomization,
          isValidForAdvancedFind: definition.isValidForAdvancedFind,
          isValidForFormDesigner: definition.isValidForFormDesigner,
          isValidForViewDesigner: definition.isValidForViewDesigner,
          isActive: true,
        },
        update: {
          isSystem: true,
          isCustom: false,
          moduleKey: definition.moduleKey,
          ownershipType: definition.ownershipType,
          displayOrder: definition.displayOrder,
          isCustomizable: definition.isCustomizable,
          isVisibleInCustomization: definition.isVisibleInCustomization,
          isValidForAdvancedFind: definition.isValidForAdvancedFind,
          isValidForFormDesigner: definition.isValidForFormDesigner,
          isValidForViewDesigner: definition.isValidForViewDesigner,
          isActive: true,
        },
      });

      await upsertSolutionComponent(client, tenant.id, solution.id, {
        componentType: 'table',
        objectId: table.id,
        objectKey: table.tableKey,
        tableId: table.id,
        isSystem: true,
        isCustom: false,
      });
      componentCount += 1;

      for (const [index, column] of definition.columns.entries()) {
        const row = await client.customizationColumn.upsert({
          where: {
            tenantId_tableId_columnKey: {
              tenantId: tenant.id,
              tableId: table.id,
              columnKey: column.columnKey,
            },
          },
          create: {
            tenantId: tenant.id,
            tableId: table.id,
            columnKey: column.columnKey,
            systemName: column.columnKey,
            displayName: column.displayName,
            dataType: column.dataType as CustomizationFieldDataType,
            fieldType: column.dataType as CustomizationFieldDataType,
            isSystem: true,
            isCustom: false,
            isActive: true,
            isRequired: column.isRequired ?? false,
            isSearchable: column.isSearchable ?? false,
            isFilterable: column.isFilterable ?? true,
            isSortable: column.isSortable ?? true,
            isVisible: column.isVisible ?? true,
            isVisibleInCustomization: column.isVisibleInCustomization ?? true,
            isValidForFormDesigner: column.isValidForFormDesigner ?? true,
            isValidForViewDesigner: column.isValidForViewDesigner ?? true,
            isReadOnly: column.isReadOnly ?? true,
            sortOrder: column.sortOrder ?? index * 10,
          },
          update: {
            isSystem: true,
            isCustom: false,
            displayName: column.displayName,
            isRequired: column.isRequired ?? false,
            isSearchable: column.isSearchable ?? false,
            isFilterable: column.isFilterable ?? true,
            isSortable: column.isSortable ?? true,
            isVisible: column.isVisible ?? true,
            isVisibleInCustomization: column.isVisibleInCustomization ?? true,
            isValidForFormDesigner: column.isValidForFormDesigner ?? true,
            isValidForViewDesigner: column.isValidForViewDesigner ?? true,
            isReadOnly: column.isReadOnly ?? true,
            sortOrder: column.sortOrder ?? index * 10,
          },
        });
        await upsertSolutionComponent(client, tenant.id, solution.id, {
          componentType: 'column',
          objectId: row.id,
          objectKey: `${table.tableKey}.${row.columnKey}`,
          tableId: table.id,
          isSystem: true,
          isCustom: false,
        });
        componentCount += 1;
      }

      const columns = await client.customizationColumn.findMany({
        where: {
          tenantId: tenant.id,
          tableId: table.id,
          isVisible: true,
          isVisibleInCustomization: true,
        },
        orderBy: [{ sortOrder: 'asc' }, { columnKey: 'asc' }],
      });
      const formColumns = columns.filter(isDesignerColumn);
      const viewColumns = columns.filter(isViewDesignerColumn);
      const form = await client.customizationForm.upsert({
        where: {
          tenantId_tableId_formKey: {
            tenantId: tenant.id,
            tableId: table.id,
            formKey: 'main',
          },
        },
        create: {
          tenantId: tenant.id,
          tableId: table.id,
          formKey: 'main',
          name: `${table.displayName} Main Form`,
          description: `Default system form for ${table.displayName}.`,
          type: 'main',
          isDefault: true,
          isActive: true,
          isSystem: true,
          isCustom: false,
          layoutJson: buildSeedFormLayout(table.tableKey, formColumns),
        },
        update: { isSystem: true, isCustom: false },
      });
      await upsertSolutionComponent(client, tenant.id, solution.id, {
        componentType: 'form',
        objectId: form.id,
        objectKey: `${table.tableKey}.${form.formKey}`,
        tableId: table.id,
        isSystem: true,
        isCustom: false,
      });
      componentCount += 1;

      const view = await client.customizationView.upsert({
        where: {
          tenantId_tableId_viewKey: {
            tenantId: tenant.id,
            tableId: table.id,
            viewKey: 'active',
          },
        },
        create: {
          tenantId: tenant.id,
          tableId: table.id,
          viewKey: 'active',
          name: `Active ${table.pluralDisplayName}`,
          description: `Default active ${table.pluralDisplayName} view.`,
          type: 'system',
          isDefault: true,
          isHidden: false,
          isSystem: true,
          isCustom: false,
          columnsJson: viewColumns.slice(0, 8).map((column, index) => ({
            columnKey: column.columnKey,
            label: column.displayName,
            sequence: index * 10,
          })),
          filtersJson: [],
          sortingJson: [],
          visibilityScope: 'tenant',
        },
        update: { isSystem: true, isCustom: false },
      });
      await upsertSolutionComponent(client, tenant.id, solution.id, {
        componentType: 'view',
        objectId: view.id,
        objectKey: `${table.tableKey}.${view.viewKey}`,
        tableId: table.id,
        isSystem: true,
        isCustom: false,
      });
      componentCount += 1;
    }
  }
  return componentCount;
}

async function upsertSolutionComponent(
  client: PrismaClient,
  tenantId: string,
  solutionId: string,
  component: {
    componentType: CustomizationSolutionComponentType;
    objectId: string;
    objectKey: string;
    tableId: string;
    isSystem: boolean;
    isCustom: boolean;
  },
) {
  await client.customizationSolutionComponent.upsert({
    where: {
      solutionId_componentType_objectId: {
        solutionId,
        componentType: component.componentType,
        objectId: component.objectId,
      },
    },
    create: {
      tenantId,
      solutionId,
      ...component,
      isManaged: false,
    },
    update: {
      objectKey: component.objectKey,
      tableId: component.tableId,
      isSystem: component.isSystem,
      isCustom: component.isCustom,
    },
  });
}

function buildSeedFormLayout(
  tableKey: string,
  columns: Array<{
    columnKey: string;
    displayName: string;
    isRequired: boolean;
    isReadOnly: boolean;
    isVisible: boolean;
  }>,
): Prisma.InputJsonValue {
  return {
    tabs: [
      {
        id: 'summary',
        label: 'Summary',
        sequence: 10,
        sections: [
          {
            id: 'general',
            label: 'General',
            labelVisible: true,
            columns: 2,
            layout: 'twoColumns',
            isVisible: true,
            sequence: 10,
            fields: columns.slice(0, 24).map((column, index) => ({
              columnKey: column.columnKey,
              label: column.displayName,
              required: column.isRequired,
              readOnly: column.isReadOnly,
              isVisible: column.isVisible,
              sequence: index * 10,
            })),
          },
        ],
      },
    ],
    metadata: { tableKey, generatedBy: 'seed-config' },
  };
}

export async function seedNotificationConfig(client: PrismaClient) {
  for (const event of NOTIFICATION_EVENT_CATALOG) {
    await client.notificationEvent.upsert({
      where: { code: event.code },
      create: {
        code: event.code,
        name: event.name,
        description: event.description,
        category: event.category,
        enabledByDefault: event.enabledByDefault,
        supportedChannels: event.defaultChannels,
        systemDefined: true,
      },
      update: {
        name: event.name,
        description: event.description,
        category: event.category,
        enabledByDefault: event.enabledByDefault,
        supportedChannels: event.defaultChannels,
        systemDefined: true,
      },
    });
  }

  console.log(
    `Notification events created/updated: ${NOTIFICATION_EVENT_CATALOG.length}`,
  );

  /*
   * ITEM-0169. Retiring LEAVE_APPROVAL_REQUEST/LEAVE_APPROVED in favour of
   * their dotted-form successors must not orphan a tenant's existing
   * preference. Mirrors NotificationsRepository.migrateRetiredEventPreferences
   * — duplicated rather than imported because this script runs outside the
   * Nest DI graph against a plain PrismaClient. Idempotent: after the first
   * deploy that runs this, no retired-code rows remain, so every later deploy
   * finds nothing to migrate.
   */
  let migratedPreferences = 0;
  for (const [retiredCode, canonicalCode] of Object.entries(
    RETIRED_EVENT_ALIASES,
  )) {
    const retiredRows = await client.notificationPreference.findMany({
      where: { eventCode: retiredCode },
    });

    for (const row of retiredRows) {
      const canonicalExists = await client.notificationPreference.findUnique({
        where: {
          scopeKey_eventCode_channel: {
            scopeKey: row.scopeKey,
            eventCode: canonicalCode,
            channel: row.channel,
          },
        },
      });

      if (!canonicalExists) {
        await client.notificationPreference.create({
          data: {
            tenantId: row.tenantId,
            userId: row.userId,
            scopeKey: row.scopeKey,
            eventCode: canonicalCode,
            channel: row.channel,
            enabled: row.enabled,
            metadata: row.metadata ?? Prisma.JsonNull,
          },
        });
        migratedPreferences += 1;
      }

      await client.notificationPreference.delete({ where: { id: row.id } });
    }
  }

  if (migratedPreferences > 0) {
    console.log(
      `Notification preferences migrated off retired event codes: ${migratedPreferences}`,
    );
  }
}

/**
 * Gives every tenant the default leave types it is missing, and touches nothing
 * else. This runs on every deploy, so it must be idempotent in the strong sense:
 * a type an admin renamed, re-categorised or deliberately deactivated stays
 * exactly as they left it. It used to update existing rows and force
 * `isActive: true`, silently re-enabling deactivated leave types at each
 * release. Returns how many defaults each tenant is now guaranteed to have.
 */
export async function seedTenantLeaveTypes(
  client: PrismaClient,
  tenants: TenantSeedTarget[],
) {
  let count = 0;

  for (const tenant of tenants) {
    await ensureDefaultLeaveTypes(client, tenant.id);
    count += DEFAULT_LEAVE_TYPES.length;
  }

  return count;
}

export async function verifyRequiredSeedData(
  client: PrismaClient,
  tenants: TenantSeedTarget[],
) {
  const failures: string[] = [];

  const [
    countryCount,
    stateCount,
    cityCount,
    relationTypeCount,
    documentTypeCount,
    documentCategoryCount,
  ] = await Promise.all([
    client.country.count({
      where: {
        isActive: true,
        code: { in: DEFAULT_COUNTRIES.map((country) => country.code) },
      },
    }),
    client.stateProvince.count({
      where: {
        isActive: true,
        country: {
          code: { in: DEFAULT_COUNTRIES.map((country) => country.code) },
        },
      },
    }),
    client.city.count({
      where: {
        isActive: true,
        country: {
          code: { in: DEFAULT_COUNTRIES.map((country) => country.code) },
        },
      },
    }),
    client.relationType.count({
      where: {
        tenantId: null,
        isActive: true,
        key: { in: DEFAULT_RELATION_TYPES.map((item) => item.key) },
      },
    }),
    client.documentType.count({
      where: {
        tenantId: null,
        isActive: true,
        key: { in: DEFAULT_DOCUMENT_TYPES.map((item) => item.key) },
      },
    }),
    client.documentCategory.count({
      where: {
        tenantId: null,
        isActive: true,
        code: { in: DEFAULT_DOCUMENT_CATEGORIES.map((item) => item.code) },
      },
    }),
  ]);

  if (countryCount < DEFAULT_COUNTRIES.length) {
    failures.push(
      `Country reference data incomplete (${countryCount}/${DEFAULT_COUNTRIES.length}).`,
    );
  }
  if (stateCount < DEFAULT_STATES.length) {
    failures.push(
      `State / Province reference data incomplete (${stateCount}/${DEFAULT_STATES.length}).`,
    );
  }
  if (cityCount < DEFAULT_CITIES.length) {
    failures.push(
      `City reference data incomplete (${cityCount}/${DEFAULT_CITIES.length}).`,
    );
  }
  if (relationTypeCount < DEFAULT_RELATION_TYPES.length) {
    failures.push(
      `Emergency Contact Relation Type data incomplete (${relationTypeCount}/${DEFAULT_RELATION_TYPES.length}).`,
    );
  }
  if (documentTypeCount < DEFAULT_DOCUMENT_TYPES.length) {
    failures.push(
      `Employee document type data incomplete (${documentTypeCount}/${DEFAULT_DOCUMENT_TYPES.length}).`,
    );
  }
  if (documentCategoryCount < DEFAULT_DOCUMENT_CATEGORIES.length) {
    failures.push(
      `Employee document category data incomplete (${documentCategoryCount}/${DEFAULT_DOCUMENT_CATEGORIES.length}).`,
    );
  }

  // ADR-0027: partner create allocates from these rows and fails without them.
  const numberSequenceKeys = PLATFORM_NUMBER_SEQUENCE_DEFAULTS.map(
    (sequence) => sequence.key,
  );
  const presentSequences = await client.platformNumberSequence.findMany({
    where: { key: { in: [...numberSequenceKeys] } },
    select: { key: true },
  });
  const missingSequences = numberSequenceKeys.filter(
    (key) => !presentSequences.some((row) => row.key === key),
  );
  if (missingSequences.length > 0) {
    failures.push(
      `Platform number sequence(s) missing: ${missingSequences.join(', ')}.`,
    );
  }

  for (const tenant of tenants) {
    const [
      leaveTypeCount,
      designationCount,
      employeeLevelCount,
      locationCount,
      workScheduleCount,
      projectRoleCount,
    ] = await Promise.all([
      client.leaveType.count({
        where: {
          tenantId: tenant.id,
          // Existence, not activity: an admin may deactivate a default type, and
          // that must not fail the release verification.
          code: { in: DEFAULT_LEAVE_TYPES.map((item) => item.code) },
        },
      }),
      client.designation.count({
        where: {
          tenantId: tenant.id,
          isActive: true,
          name: { in: DEFAULT_DESIGNATIONS.map((item) => item.name) },
        },
      }),
      client.employeeLevel.count({
        where: {
          tenantId: tenant.id,
          isActive: true,
          code: { in: DEFAULT_EMPLOYEE_LEVELS.map((item) => item.code) },
        },
      }),
      client.location.count({
        where: {
          tenantId: tenant.id,
          isActive: true,
          code: 'HQ',
        },
      }),
      client.workSchedule.count({
        where: {
          tenantId: tenant.id,
          isActive: true,
          code: 'STANDARD_WEEK',
        },
      }),
      client.projectRole.count({
        where: {
          tenantId: tenant.id,
          code: {
            in: ['DEVELOPER', 'QA', 'BA', 'PM', 'CONSULTANT', 'DESIGNER'],
          },
          isActive: true,
        },
      }),
    ]);

    if (leaveTypeCount < DEFAULT_LEAVE_TYPES.length) {
      failures.push(
        `${tenant.name}: leave type reference data incomplete (${leaveTypeCount}/${DEFAULT_LEAVE_TYPES.length}).`,
      );
    }
    // ITEM-0115 - departments are no longer seeded, so their presence is no
    // longer required here; see `seedTenantWorkforceReferenceData`.
    if (designationCount < DEFAULT_DESIGNATIONS.length) {
      failures.push(
        `${tenant.name}: designation lookup data incomplete (${designationCount}/${DEFAULT_DESIGNATIONS.length}).`,
      );
    }
    if (employeeLevelCount < DEFAULT_EMPLOYEE_LEVELS.length) {
      failures.push(
        `${tenant.name}: employee level lookup data incomplete (${employeeLevelCount}/${DEFAULT_EMPLOYEE_LEVELS.length}).`,
      );
    }
    if (locationCount < 1) {
      failures.push(`${tenant.name}: work site lookup data is missing.`);
    }
    if (workScheduleCount < 1) {
      failures.push(`${tenant.name}: default work schedule is missing.`);
    }
    if (projectRoleCount < 6) {
      failures.push(
        `${tenant.name}: recruitment/project role lookup data incomplete (${projectRoleCount}/6).`,
      );
    }
  }

  if (failures.length > 0) {
    throw new Error(
      [
        'Seed verification failed. Reference data missing. Please run seed-config and review the failures below:',
        ...failures.map((failure) => `- ${failure}`),
      ].join('\n'),
    );
  }

  console.log('Seed reference data verification passed.');
}

/*
 * BUG-3500. Retires the per-tenant auth templates this function used to write.
 *
 * It used to upsert an ACTIVE `isSystem` copy of the activation, password reset
 * and OTP templates into every tenant's own scope, rewriting them on every run.
 * Tenant scope is tried before SYSTEM, so those hidden rows, not the system
 * templates, were what auth emails used. They were not listed on any screen, and
 * they held the exact key a tenant's Customize needs, so customizing an auth
 * template failed on the unique constraint.
 *
 * Each such row is re-keyed and archived. It is not deleted, so delivery history
 * keeps its template and the step can be reversed. Only rows that are still
 * seed-owned (`isSystem`, the tenant's own scope, never saved by a person) are
 * touched. Idempotent: once re-keyed, a row no longer matches the filter.
 *
 * Kept under its original name because `seed-demo.ts` calls it.
 */
export async function seedTenantEmailTemplates(
  client: PrismaClient,
  tenants: TenantSeedTarget[],
) {
  let retired = 0;

  for (const tenant of tenants) {
    const scopeKey = buildTenantNotificationScopeKey(tenant.id);
    const legacyRows = await client.emailTemplate.findMany({
      where: {
        tenantId: tenant.id,
        scopeKey,
        isSystem: true,
        updatedBy: null,
        templateKey: { in: [...AUTH_EVENT_CODES] },
      },
      select: { id: true, templateKey: true },
    });

    for (const row of legacyRows) {
      await client.emailTemplate.updateMany({
        where: { id: row.id, tenantId: tenant.id, isSystem: true },
        data: {
          templateKey: `${row.templateKey}${RETIRED_TENANT_DEFAULT_TEMPLATE_SUFFIX}`,
          status: EmailTemplateStatus.ARCHIVED,
        },
      });
      retired += 1;
    }
  }

  return retired;
}

export async function seedTenantNotificationPreferences(
  client: PrismaClient,
  tenants: TenantSeedTarget[],
) {
  let count = 0;

  for (const tenant of tenants) {
    const scopeKey = buildTenantNotificationScopeKey(tenant.id);

    for (const eventCode of AUTH_EVENT_CODES) {
      await client.notificationPreference.upsert({
        where: {
          scopeKey_eventCode_channel: {
            scopeKey,
            eventCode,
            channel: NotificationChannel.EMAIL,
          },
        },
        create: {
          tenantId: tenant.id,
          userId: null,
          scopeKey,
          eventCode,
          channel: NotificationChannel.EMAIL,
          enabled: true,
          metadata: Prisma.JsonNull,
        },
        /* DP-QA-039: a tenant that switched this event off keeps it off. */
        update: {},
      });
      count += 1;
    }
  }

  return count;
}

export async function seedTenantNotificationSettings(
  client: PrismaClient,
  tenants: TenantSeedTarget[],
) {
  let count = 0;

  for (const tenant of tenants) {
    await client.tenantSetting.upsert({
      where: {
        tenantId_category_key: {
          tenantId: tenant.id,
          category: 'notifications',
          key: 'emailEnabled',
        },
      },
      create: {
        tenantId: tenant.id,
        category: 'notifications',
        key: 'emailEnabled',
        value: true,
      },
      /* DP-QA-039: a tenant that turned e-mail off keeps it off. */
      update: {},
    });
    count += 1;
  }

  return count;
}

/**
 * BUG-3355 — the owner decided concurrent sessions are allowed by default.
 * `TenantAuthPolicyService` already reads an absent `allowMultipleActiveSessions`
 * row as `true`, so this seed is not load-bearing for correctness. It exists so
 * every tenant carries an explicit, inspectable record of the decision rather
 * than an absence a future reader could mistake for "nobody decided" — the
 * exact ambiguity this bug was about. Idempotent: safe to re-run against
 * tenants that already have the row.
 */
export async function seedTenantSessionPolicyDefaults(
  client: PrismaClient,
  tenants: TenantSeedTarget[],
) {
  let count = 0;

  for (const tenant of tenants) {
    await client.tenantSetting.upsert({
      where: {
        tenantId_category_key: {
          tenantId: tenant.id,
          category: 'security',
          key: 'allowMultipleActiveSessions',
        },
      },
      create: {
        tenantId: tenant.id,
        category: 'security',
        key: 'allowMultipleActiveSessions',
        value: true,
      },
      /*
       * Never overwrite a tenant that already decided this — `update: {}`
       * would be a no-op write; an explicit skip makes that intent readable.
       * A tenant that has explicitly set this to `false` keeps that choice
       * across re-seeds.
       */
      update: {},
    });
    count += 1;
  }

  return count;
}

export async function seedTenantInAppNotificationTemplates(
  client: PrismaClient,
  tenants: TenantSeedTarget[],
) {
  let count = 0;
  for (const tenant of tenants) {
    for (const [
      templateKey,
      moduleKey,
      titleTemplate,
      summaryTemplate,
      bodyTemplate,
    ] of DEFAULT_NOTIFICATION_TEMPLATES) {
      await client.notificationTemplate.upsert({
        where: {
          tenantId_templateKey: {
            tenantId: tenant.id,
            templateKey,
          },
        },
        create: {
          tenantId: tenant.id,
          templateKey,
          moduleKey,
          titleTemplate,
          summaryTemplate,
          bodyTemplate,
          enabled: true,
        },
        /* DP-QA-039: tenant-edited wording and the enabled flag survive a deploy. */
        update: {},
      });
      count += 1;
    }
  }
  return count;
}

export async function seedTenantNotificationRules(
  client: PrismaClient,
  tenants: TenantSeedTarget[],
) {
  let count = 0;
  for (const tenant of tenants) {
    for (const [
      moduleKey,
      eventKey,
      recipientResolverType,
      templateKey,
      displayMode,
      priority,
      requiresAction,
      metadata,
    ] of DEFAULT_NOTIFICATION_RULES) {
      await client.notificationRule.upsert({
        where: {
          tenantId_moduleKey_eventKey_recipientResolverType: {
            tenantId: tenant.id,
            moduleKey,
            eventKey,
            recipientResolverType,
          },
        },
        create: {
          tenantId: tenant.id,
          moduleKey,
          eventKey,
          recipientResolverType,
          templateKey,
          channels: [NotificationChannel.IN_APP],
          displayMode,
          priority,
          requiresAction,
          expireOnEvents: [],
          metadata: metadata as Prisma.InputJsonValue,
          enabled: true,
        },
        /* DP-QA-039: tenant-edited rules (channels, enabled) survive a deploy. */
        update: {},
      });
      count += 1;
    }
  }
  return count;
}

export async function seedTenantConsoleProviders(
  client: PrismaClient,
  tenants: TenantSeedTarget[],
  env: EmailProviderEnvironment = process.env,
) {
  /*
   * BUG-3501 / ADR-0015. Render's pre-deploy step runs `seed:config` on every
   * deploy, and this used to give every tenant without an enabled provider an
   * enabled, default Console provider — so production quietly re-created the
   * sink the demo tenant's mail disappeared into, on each release. Production
   * resolution now ignores sink rows anyway; not creating them keeps the
   * Providers screen from listing a provider nobody chose.
   */
  if (sinkEmailProvidersRetired(env)) {
    return 0;
  }

  let count = 0;

  for (const tenant of tenants) {
    /*
     * A safe default is for a tenant that has configured nothing. ANY existing
     * provider row - SMTP, enabled or not, verified or not, or a Console row an
     * administrator switched off on purpose - is a choice this seed must not
     * overwrite or re-enable. Counting only enabled rows used to re-enable the
     * sink (and make it the default) for a tenant whose SMTP provider was merely
     * disabled, on every `seed:config` run.
     */
    const existingProviderCount = await client.emailProviderSetting.count({
      where: { tenantId: tenant.id },
    });

    if (existingProviderCount > 0) {
      continue;
    }

    await client.emailProviderSetting.create({
      data: {
        tenantId: tenant.id,
        providerType: EmailProviderType.CONSOLE,
        providerName: 'Console Provider',
        enabled: true,
        isDefault: true,
        fromEmail: 'no-reply@dijipeople.local',
        fromName: tenant.name || 'DijiPeople',
        replyToEmail: null,
        configuration: {},
      },
    });
    count += 1;
  }

  return count;
}

if (require.main === module) {
  runSeedConfig()
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}

/**
 * Default approval matrices.
 *
 * The approval resolver falls back to reporting-manager then HR when a tenant
 * has no matrix, so approvals still route without these rows — but that routing
 * is invisible in the UI and cannot be edited. Seeding explicit defaults makes
 * the behaviour discoverable and gives administrators a starting point to
 * adjust rather than a blank Approval Matrices screen.
 *
 * Only seeded when a tenant has no matrix for that module, so any configuration
 * an administrator has already made is never overwritten.
 */
/*
 * The default approval chains moved to
 * `src/modules/approvals/default-approval-matrices.ts` (ITEM-0113), so the
 * invariant they must satisfy can be tested. This file creates a Prisma
 * client at import time, so a spec cannot import it - and jest's rootDir is
 * `src`, so a spec next to this file would never run either.
 */

export async function seedTenantDefaultApprovalMatrices(
  client: PrismaClient,
  tenants: TenantSeedTarget[],
) {
  // Logic lives beside the constants so a spec can exercise it (DP-QA-036).
  return seedDefaultApprovalMatrices(client, tenants);
}
