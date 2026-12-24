import {
  Prisma,
  ApprovalActionType,
  ApprovalAssignmentStatus,
  ApprovalRequestStatus,
  AttendanceCorrectionStatus,
  AttendanceCorrectionType,
  AttendanceEntrySource,
  AttendanceEntryStatus,
  EmployeeWorkMode,
  AttendanceImportBatchStatus,
  AttendanceMethod,
  AttendanceMode,
  GenericApprovalStepStatus,
  LeaveRequestStatus,
  NotificationRecipientResolverType,
  SecurityAccessLevel,
  SecurityPrivilege,
  SlaStatus,
  SlaTargetType,
  WorkWeekday,
} from '@prisma/client';
import {
  BadRequestException,
  Inject,
  Logger,
  forwardRef,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { AuditService } from '../audit/audit.service';
import { AUDIT_ACTIONS } from '../../common/constants/audit-actions';
import {
  ENTITY_KEYS,
  ROLE_KEYS,
  SECURITY_ACCESS_LEVEL_WEIGHT,
} from '../../common/constants/rbac-matrix';
import { hasElevatedTenantRole } from '../../common/security/elevated-tenant-roles';
import { resolveEffectiveAccessLevel } from '../../common/security/rbac-query-scope';
import { PrismaService } from '../../common/prisma/prisma.service';
import { buildCsvTemplate, type CsvFile } from '../../common/utils/csv.util';
import { EmployeesRepository } from '../employees/employees.repository';
import { NotificationsService } from '../notifications/notifications.service';
import {
  buildWiredWorkflowEvent,
  workflowTransitionId,
} from '../workflows/workflow-registry';
import { TenantSettingsResolverService } from '../tenant-settings/tenant-settings-resolver.service';
import { ConfigurationResolverService } from '../tenant-settings/configuration-resolver.service';
import {
  AttendanceEntryWithRelations,
  AttendanceRepository,
} from './attendance.repository';
import {
  addUtcDays,
  businessDateAtUtcMidnight,
  combineDateAndTimeInTimezone,
  differenceInMinutes,
  formatBusinessDateKey,
  isWithinOvernightShiftCarryover,
  resolveShiftWindow,
  toWeekday,
} from './attendance-time.util';
import {
  AttendanceWebAttendanceService,
  type WebAttendanceDecision,
} from '../attendance-engine/attendance-web-attendance.service';
import { AttendanceReconciliationQueueService } from '../attendance-engine/attendance-reconciliation-queue.service';
import { AttendancePolicyResolverService } from '../attendance-engine/attendance-policy-resolver.service';
import { AttendanceCorrectionActionDto } from './dto/attendance-correction-action.dto';
import { AttendanceCorrectionCancelDto } from './dto/attendance-correction-cancel.dto';
import { AttendanceCorrectionQueryDto } from './dto/attendance-correction-query.dto';
import { AttendanceQueryDto } from './dto/attendance-query.dto';
import { AttendanceSummaryQueryDto } from './dto/attendance-summary-query.dto';
import { CheckInDto } from './dto/check-in.dto';
import { CheckOutDto } from './dto/check-out.dto';
import { CreateAttendanceCorrectionRequestDto } from './dto/create-attendance-correction-request.dto';
import { CreateAttendanceIntegrationDto } from './dto/create-attendance-integration.dto';
import { CreateManualAttendanceEntryDto } from './dto/create-manual-attendance-entry.dto';
import { ImportAttendanceDto } from './dto/import-attendance.dto';
import { OverrideAttendanceEntryDto } from './dto/override-attendance-entry.dto';
import { UpdateAttendanceIntegrationDto } from './dto/update-attendance-integration.dto';
import { UpdateAttendancePolicyDto } from './dto/update-attendance-policy.dto';
import { UpdateManualAttendanceEntryDto } from './dto/update-manual-attendance-entry.dto';
import { AppError } from '../../common/errors/app-error';
import { UPLOAD_LIMITS } from '../../common/storage/upload-limits';

type UploadedFile = {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
};

type AttendancePolicyShape = {
  lateCheckInGraceMinutes: number;
  lateCheckOutGraceMinutes: number;
  requireOfficeLocationForOfficeMode: boolean;
  requireRemoteLocationForRemoteMode: boolean;
  allowRemoteWithoutLocation: boolean;
  locationCaptureRequired: boolean;
  locationRequiredForModes: AttendanceMode[];
  allowIpFallback: boolean;
  allowManualLocationException: boolean;
  locationTimeoutSeconds: number;
  locationRetryAttempts: number;
  highAccuracyLocation: boolean;
  maxAllowedAccuracyMeters: number | null;
  captureLocationOnCheckIn: boolean;
  captureLocationOnCheckOut: boolean;
  storeIpAddress: boolean;
  storeUserAgent: boolean;
  allowManualAdjustments: boolean;
  preventDuplicateAttendance: boolean;
  allowCheckInOnApprovedLeave: boolean;
  markMissingCheckout: boolean;
  allowOffDayCheckIn: boolean;
  allowHolidayCheckIn: boolean;
  allowHrAdminOverride: boolean;
  allowedModes: AttendanceMode[];
  standardWorkHoursPerDay: number;
};

/**
 * Device location capture is a platform mandate, not tenant configuration.
 *
 * THESE ARE NOT AN OVERSIGHT. They were literals scattered through
 * `resolvePolicy` and were twice filed as a bug (BUG-1981) by readers who took
 * them for a hardcoding mistake. They are the deliberate mandate landed on
 * 2026-07-29 by commit `a8c04f16`, whose migration
 * `20260728234000_attendance_mandatory_location_capture` opens with:
 *
 *   -- Attendance location is a mandatory integrity control for all
 *   -- self-service modes.
 *
 * WHAT ACTUALLY ENFORCES IT is `validateAttendanceLocationPayload`, which
 * throws `LOCATION_CAPTURE_REQUIRED` unconditionally and consults none of these
 * fields. They are what the client is *told*, so that the browser asks for a
 * position the server is going to insist on anyway. Reading them from the
 * policy row or from tenant settings would therefore change the message and not
 * the behaviour - and would make the client stop asking for a position it still
 * has to supply. Relaxing the mandate is a change to that enforcement path and
 * to the attendance engine's work-mode derivation, not to this constant.
 *
 * The matching write-side lock is `enforceCriticalAttendanceSetting` in
 * `tenant-settings.service.ts`. The two lists are related but NOT identical -
 * that file's list is about tenant settings keys, this one about resolved
 * policy fields.
 */
const MANDATORY_LOCATION_CAPTURE = {
  requireRemoteLocationForRemoteMode: true,
  allowRemoteWithoutLocation: false,
  locationCaptureRequired: true,
  locationRequiredForModes: [
    AttendanceMode.OFFICE,
    AttendanceMode.REMOTE,
    AttendanceMode.HYBRID,
  ],
  allowManualLocationException: false,
  captureLocationOnCheckIn: true,
  captureLocationOnCheckOut: true,
};

const ATTENDANCE_IMPORT_MIME_TYPES = [
  'text/csv',
  'application/vnd.ms-excel',
  'application/csv',
];

const attendanceCorrectionInclude = {
  employee: {
    select: {
      id: true,
      employeeCode: true,
      firstName: true,
      lastName: true,
      preferredName: true,
      userId: true,
      manager: { select: { id: true, userId: true } },
    },
  },
  requestedByUser: {
    select: { id: true, firstName: true, lastName: true, email: true },
  },
  actionedByUser: {
    select: { id: true, firstName: true, lastName: true, email: true },
  },
  attendanceEntry: {
    include: {
      employee: {
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
          preferredName: true,
          userId: true,
          managerEmployeeId: true,
          departmentId: true,
          department: { select: { id: true, name: true, code: true } },
          designation: { select: { id: true, name: true, level: true } },
          manager: {
            select: {
              id: true,
              employeeCode: true,
              firstName: true,
              lastName: true,
              preferredName: true,
              userId: true,
            },
          },
        },
      },
      workSchedule: true,
      officeLocation: true,
      importedBatch: true,
    },
  },
} satisfies Prisma.AttendanceCorrectionRequestInclude;

type AttendanceCorrectionWithRelations =
  Prisma.AttendanceCorrectionRequestGetPayload<{
    include: typeof attendanceCorrectionInclude;
  }>;

@Injectable()
export class AttendanceService {
  /**
   * Static so the evidence-recording path can report a failure without changing
   * the constructor every existing test already builds.
   */
  private static readonly logger = new Logger(AttendanceService.name);

  constructor(
    private readonly attendanceRepository: AttendanceRepository,
    private readonly employeesRepository: EmployeesRepository,
    private readonly tenantSettingsResolverService: TenantSettingsResolverService,
    private readonly configurationResolverService: ConfigurationResolverService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => AttendanceWebAttendanceService))
    private readonly webAttendance: AttendanceWebAttendanceService,
    @Inject(forwardRef(() => AttendanceReconciliationQueueService))
    private readonly reconciliationQueue: AttendanceReconciliationQueueService,
    @Inject(forwardRef(() => AttendancePolicyResolverService))
    private readonly policyResolver: AttendancePolicyResolverService,
  ) {}

  async checkIn(currentUser: AuthenticatedUser, dto: CheckInDto) {
    const employee = await this.getCurrentEmployee(currentUser);
    const now = new Date();
    const context = await this.resolveSelfServiceContext(
      currentUser,
      employee.id,
      now,
    );
    const [foundToday, policy, approvedLeave] = await Promise.all([
      this.attendanceRepository.findAttendanceEntryByEmployeeAndDate(
        currentUser.tenantId,
        employee.id,
        context.attendanceDate,
      ),
      this.resolvePolicy(currentUser.tenantId),
      this.findApprovedLeave(
        currentUser.tenantId,
        employee.id,
        context.attendanceDate,
      ),
    ]);
    let existingToday = foundToday;

    if (
      existingToday &&
      policy.preventDuplicateAttendance &&
      isCompletedBeforeCurrentShiftWindow(existingToday, context)
    ) {
      const previousAttendanceDate = addUtcDays(context.attendanceDate, -1);
      const previousEntry =
        await this.attendanceRepository.findAttendanceEntryByEmployeeAndDate(
          currentUser.tenantId,
          employee.id,
          previousAttendanceDate,
        );

      if (!previousEntry) {
        await this.attendanceRepository.updateAttendanceEntry(
          currentUser.tenantId,
          existingToday.id,
          {
            date: previousAttendanceDate,
            updatedById: currentUser.userId,
          },
        );
        existingToday = null;
      }
    }

    if (existingToday && policy.preventDuplicateAttendance) {
      throw new ConflictException('Already checked in today.');
    }
    if (approvedLeave && !policy.allowCheckInOnApprovedLeave) {
      throw new ConflictException(
        'Check in is unavailable because you have approved leave today.',
      );
    }
    if (context.configurationError) {
      throw new BadRequestException(context.configurationError);
    }
    if (context.isOffDay && !policy.allowOffDayCheckIn) {
      throw new ConflictException(
        `Check in is unavailable because ${formatBusinessDateKey(context.attendanceDate)} is a scheduled off day.`,
      );
    }
    if (context.holiday && !policy.allowHolidayCheckIn) {
      throw new ConflictException(
        `Check in is unavailable because today is ${context.holiday.name}.`,
      );
    }
    if (!context.shift) {
      throw new BadRequestException(
        'The resolved work schedule does not provide a shift for today.',
      );
    }

    // THE SERVER DECIDES THE WORK MODE, not the browser.
    //
    // `dto.attendanceMode` is retained for backward compatibility with existing
    // clients, but it is a hint and nothing more. Whether the employee is inside
    // an authorised work site, whether that site requires a device, and whether
    // their work arrangement permits remote work are all decided from the
    // reported coordinates on the server. A client-asserted mode would make the
    // office-device rule a suggestion anyone could opt out of.
    const webDecision = await this.evaluateWebAttendance(
      currentUser,
      employee.id,
      dto,
      now,
      'CHECK_IN',
      context.attendanceDate,
    );

    /*
     * The mode is derived, never chosen by the caller.
     *
     * With a position — which every current client sends, unconditionally — the
     * geofence decision is the answer and the client's opinion is discarded.
     * That is what makes the office-device rule enforceable: a browser can no
     * longer declare itself REMOTE while standing in a device-required office.
     *
     * Without a position the server falls back to the employee's own configured
     * arrangement, which is still a server-held fact. `dto.attendanceMode` is
     * consulted last and only when the server genuinely has no opinion — an
     * employee with no work mode recorded, reached by an older client. Dropping
     * it outright would silently force those tenants to OFFICE.
     */
    const attendanceMode = webDecision
      ? toAttendanceMode(webDecision.workMode)
      : employee.workMode
        ? toAttendanceMode(employee.workMode)
        : (dto.attendanceMode ?? AttendanceMode.OFFICE);
    const officeLocation = await this.validateModeAndLocation(
      currentUser.tenantId,
      attendanceMode,
      policy,
      // The work site the geofence resolved wins over whatever the client named:
      // a browser must not be able to claim attendance at an office it is not at.
      webDecision?.workSiteId ?? dto.officeLocationId,
      dto.remoteLatitude,
      dto.remoteLongitude,
      false,
    );
    const locationAudit = this.validateAttendanceLocationPayload(
      'checkIn',
      attendanceMode,
      policy,
      dto,
      now,
    );

    const capturedAt =
      locationAudit.locationCapturedAt ??
      parseLocationCapturedAt(dto.locationCapturedAt, now);
    const lateCheckIn = resolveLateCheckIn(
      context.workSchedule,
      policy,
      now,
      context.shift,
    );
    let entry: AttendanceEntryWithRelations;
    try {
      entry = await this.attendanceRepository.createAttendanceEntry({
        tenantId: currentUser.tenantId,
        employeeId: employee.id,
        workScheduleId: context.workSchedule?.id,
        shiftTemplateId: context.shift.id,
        officeLocationId: officeLocation?.id,
        date: context.attendanceDate,
        checkIn: now,
        attendanceMode,
        status: AttendanceEntryStatus.CHECKED_IN,
        source: AttendanceEntrySource.WEB,
        checkInSource: AttendanceEntrySource.WEB,
        checkInNote: normalizeOptionalText(dto.note),
        workSummary: normalizeOptionalText(dto.workSummary),
        notes: mergeNotes(undefined, dto.note),
        remoteLatitude: dto.remoteLatitude,
        remoteLongitude: dto.remoteLongitude,
        checkInLatitude: locationAudit.latitude ?? dto.remoteLatitude,
        checkInLongitude: locationAudit.longitude ?? dto.remoteLongitude,
        checkInLocationAccuracy:
          locationAudit.accuracyMeters ?? dto.locationAccuracy,
        checkInLocationCapturedAt: capturedAt,
        locationLatitude: locationAudit.latitude,
        locationLongitude: locationAudit.longitude,
        locationAccuracyMeters: locationAudit.accuracyMeters,
        locationSource: locationAudit.source,
        locationConfidence: locationAudit.confidence,
        locationCapturedAt: capturedAt,
        locationPermissionState: locationAudit.permissionState,
        locationFailureReason: locationAudit.failureReason,
        ipAddress: locationAudit.ipAddress,
        userAgent: locationAudit.userAgent,
        manualLocationExceptionRequested:
          locationAudit.manualLocationExceptionRequested,
        manualLocationExceptionReason: locationAudit.manualExceptionReason,
        locationPolicySnapshot: locationAudit.policySnapshot,
        remoteAddressText: normalizeOptionalText(dto.remoteAddressText),
        checkInAddressText:
          normalizeOptionalText(dto.checkInAddressText) ??
          normalizeOptionalText(dto.remoteAddressText),
        isLateCheckIn: lateCheckIn.isLate,
        lateCheckInMinutes: lateCheckIn.minutesLate,
        createdById: currentUser.userId,
        updatedById: currentUser.userId,
      });
    } catch (error) {
      if (isAttendanceCreateConflict(error)) {
        throw new ConflictException('Already checked in today.');
      }

      throw error;
    }

    await this.auditService.log({
      tenantId: currentUser.tenantId,
      actorUserId: currentUser.userId,
      action: 'attendance.checked_in',
      entityType: 'AttendanceEntry',
      entityId: entry.id,
      afterSnapshot: {
        attendanceMode: entry.attendanceMode,
        employeeId: entry.employeeId,
        officeLocationId: entry.officeLocationId,
        status: entry.status,
      },
    });

    if (entry.isLateCheckIn || entry.status === AttendanceEntryStatus.LATE) {
      await this.emitAttendanceExceptionNotification(
        currentUser,
        entry,
        'late_check_in',
      );
    }

    await this.recordSelfServiceEvidence(
      currentUser,
      employee.id,
      'CHECK_IN',
      now,
      webDecision,
      { attendanceDate: context.attendanceDate, timezone: context.timezone },
    );

    return this.mapAttendanceEntry(entry, currentUser);
  }

  async checkOut(currentUser: AuthenticatedUser, dto: CheckOutDto) {
    const employee = await this.getCurrentEmployee(currentUser);
    const now = new Date();
    const currentContext = await this.resolveSelfServiceContext(
      currentUser,
      employee.id,
      now,
    );
    const openEntry = await this.attendanceRepository.findOpenAttendanceEntry(
      currentUser.tenantId,
      employee.id,
    );
    const existing =
      openEntry ??
      (await this.attendanceRepository.findAttendanceEntryByEmployeeAndDate(
        currentUser.tenantId,
        employee.id,
        currentContext.attendanceDate,
      ));

    if (!existing) {
      throw new BadRequestException('Check out requires a check in today.');
    }
    if (!existing.checkIn) {
      throw new BadRequestException('Check out requires a check in today.');
    }
    if (existing.checkOut) {
      throw new ConflictException('Already checked out.');
    }

    if (now < existing.checkIn) {
      throw new BadRequestException(
        'Check-out time cannot be earlier than check-in time.',
      );
    }

    const policy = await this.resolvePolicy(currentUser.tenantId);
    /*
     * Check-out does not re-validate the mode and work site. It used to, and
     * that trapped entries open for ever (BUG-2494).
     *
     * Mode and office location are *check-in* preconditions, decided from the
     * position at check-in and committed then. Check-out accepts neither — the
     * DTO has no mode and no office location — so re-running that gate can only
     * ever fail on data this service already accepted, and when it fails the
     * employee has nothing to correct. Production carried an entry open from
     * `12:43:50Z` that returned `400 "Office location is required for office
     * attendance."` on every attempt, because it held `attendanceMode: OFFICE`
     * with `officeLocationId: null`.
     *
     * That combination is not an anomaly to clean up; several ordinary routes
     * produce it. `officeLocation` is `onDelete: SetNull`, so retiring a work
     * site nulls the column on every entry referencing it and traps everyone
     * currently checked in there. Disabling a mode in policy after check-in
     * traps every open entry in that mode the same way, with a different
     * message. The read path already resolves
     * `entry.officeLocation ?? entry.employee.location`, so the platform's own
     * serialiser considered these entries perfectly located while the validator
     * called them invalid.
     *
     * What check-out *can* validate is what the client is submitting now, and
     * `validateAttendanceLocationPayload` below does exactly that. Deliberately
     * not defaulting the missing work site from `employee.location` here: that
     * would hide the trap while attributing attendance to an office no geofence
     * confirmed, which is the integrity control check-in exists to enforce.
     *
     * A record this system accepted must always be closable.
     */
    const locationAudit = this.validateAttendanceLocationPayload(
      'checkOut',
      existing.attendanceMode,
      policy,
      dto,
      now,
    );

    const capturedAt =
      locationAudit.locationCapturedAt ??
      parseLocationCapturedAt(dto.locationCapturedAt, now);
    const attendanceContext =
      existing.date.getTime() === currentContext.attendanceDate.getTime()
        ? currentContext
        : await this.resolveSelfServiceContext(
            currentUser,
            employee.id,
            existing.date,
          );
    // The same server-side evaluation as check-in. A remote employee finishing
    // their day from home and one standing in a device-required office are
    // different situations, and the browser is not the thing that decides which.
    const webDecision = await this.evaluateWebAttendance(
      currentUser,
      employee.id,
      dto,
      now,
      'CHECK_OUT',
      attendanceContext.attendanceDate,
    );

    const lateCheckOut = resolveLateCheckOut(
      existing.workSchedule ?? attendanceContext.workSchedule,
      policy,
      now,
      existing.shiftTemplate ?? attendanceContext.shift,
    );
    const updated = await this.attendanceRepository.updateAttendanceEntry(
      currentUser.tenantId,
      existing.id,
      {
        checkOut: now,
        checkOutNote: normalizeOptionalText(dto.note),
        workSummary:
          normalizeOptionalText(dto.workSummary) ?? existing.workSummary,
        notes: mergeNotes(existing.notes, dto.note),
        checkOutSource: AttendanceEntrySource.WEB,
        checkOutLatitude: locationAudit.latitude ?? dto.remoteLatitude,
        checkOutLongitude: locationAudit.longitude ?? dto.remoteLongitude,
        checkOutLocationAccuracy:
          locationAudit.accuracyMeters ?? dto.locationAccuracy,
        checkOutLocationCapturedAt: capturedAt,
        locationLatitude: locationAudit.latitude,
        locationLongitude: locationAudit.longitude,
        locationAccuracyMeters: locationAudit.accuracyMeters,
        locationSource: locationAudit.source,
        locationConfidence: locationAudit.confidence,
        locationCapturedAt: capturedAt,
        locationPermissionState: locationAudit.permissionState,
        locationFailureReason: locationAudit.failureReason,
        ipAddress: locationAudit.ipAddress,
        userAgent: locationAudit.userAgent,
        manualLocationExceptionRequested:
          locationAudit.manualLocationExceptionRequested,
        manualLocationExceptionReason: locationAudit.manualExceptionReason,
        locationPolicySnapshot: locationAudit.policySnapshot,
        checkOutAddressText:
          normalizeOptionalText(dto.checkOutAddressText) ??
          normalizeOptionalText(dto.remoteAddressText),
        remoteAddressText:
          normalizeOptionalText(dto.remoteAddressText) ??
          existing.remoteAddressText,
        isLateCheckOut: lateCheckOut.isLate,
        lateCheckOutMinutes: lateCheckOut.minutesLate,
        status: AttendanceEntryStatus.CHECKED_OUT,
        updatedById: currentUser.userId,
      },
    );

    if (!updated) {
      throw new NotFoundException('Attendance entry could not be reloaded.');
    }

    await this.auditService.log({
      tenantId: currentUser.tenantId,
      actorUserId: currentUser.userId,
      action: 'attendance.checked_out',
      entityType: 'AttendanceEntry',
      entityId: updated.id,
      afterSnapshot: {
        checkOut: updated.checkOut,
        isLateCheckOut: updated.isLateCheckOut,
        lateCheckOutMinutes: updated.lateCheckOutMinutes,
        workSummary: updated.workSummary,
      },
    });

    await this.recordSelfServiceEvidence(
      currentUser,
      employee.id,
      'CHECK_OUT',
      now,
      webDecision,
      {
        attendanceDate: attendanceContext.attendanceDate,
        timezone: attendanceContext.timezone,
      },
    );

    return this.mapAttendanceEntry(updated, currentUser);
  }

  async listMyAttendance(
    currentUser: AuthenticatedUser,
    query: AttendanceQueryDto,
  ) {
    const employee = await this.getCurrentEmployee(currentUser);
    const result = await this.attendanceRepository.findAttendancePage(
      currentUser.tenantId,
      query,
      { employeeId: employee.id },
    );
    const summaryItems =
      await this.attendanceRepository.findAttendanceForSummary(
        currentUser.tenantId,
        { ...query, page: 1, pageSize: 5000 },
        { employeeId: employee.id },
      );

    return this.mapAttendanceList(result.items, result.total, query, {
      scope: 'mine',
      employeeId: employee.id,
      summaryItems,
      summaryView: query.view ?? 'week',
      summaryAnchorDate: query.dateFrom ?? currentDateKey(),
    });
  }

  async getMyActiveAttendance(currentUser: AuthenticatedUser) {
    const employee = await this.getCurrentEmployee(currentUser);
    const entry = await this.attendanceRepository.findOpenAttendanceEntry(
      currentUser.tenantId,
      employee.id,
    );

    return entry ? this.mapAttendanceEntry(entry, currentUser) : null;
  }

  async getAttendanceEntry(currentUser: AuthenticatedUser, entryId: string) {
    const entry = await this.getAuthorizedAttendanceEntry(
      currentUser,
      entryId,
      false,
    );

    return this.mapAttendanceEntry(entry, currentUser);
  }

  async deleteAttendanceEntry(currentUser: AuthenticatedUser, entryId: string) {
    if (!this.canManageTenantAttendance(currentUser)) {
      throw new ForbiddenException(
        'You do not have permission to delete attendance records.',
      );
    }

    const entry = await this.attendanceRepository.findAttendanceEntryById(
      currentUser.tenantId,
      entryId,
    );

    if (!entry) {
      throw new NotFoundException('Attendance entry could not be found.');
    }

    await this.attendanceRepository.deleteAttendanceEntry(
      currentUser.tenantId,
      entryId,
    );

    await this.auditService.log({
      tenantId: currentUser.tenantId,
      actorUserId: currentUser.userId,
      action: AUDIT_ACTIONS.ATTENDANCE_DELETED,
      entityType: 'AttendanceEntry',
      entityId: entry.id,
      beforeSnapshot: {
        attendanceMode: entry.attendanceMode,
        employeeId: entry.employeeId,
        status: entry.status,
        date: entry.date,
      },
    });

    return { id: entryId, deleted: true };
  }

  async listCorrectionRequests(
    currentUser: AuthenticatedUser,
    query: AttendanceCorrectionQueryDto,
  ) {
    this.assertCanReadCorrections(currentUser);
    const where = await this.buildCorrectionWhere(currentUser, query);
    const [items, total] = await Promise.all([
      this.prisma.attendanceCorrectionRequest.findMany({
        where,
        include: attendanceCorrectionInclude,
        orderBy: [{ createdAtUtc: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.attendanceCorrectionRequest.count({ where }),
    ]);

    return {
      items: await Promise.all(
        items.map((item) => this.mapCorrectionRequest(currentUser, item)),
      ),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  }

  async getCorrectionRequest(currentUser: AuthenticatedUser, id: string) {
    const request = await this.findCorrectionRequestForUser(currentUser, id);
    return {
      item: await this.mapCorrectionRequest(currentUser, request, true),
    };
  }

  /**
   * The current user's own authorised work sites, for the correction form's
   * "Which work site?" selector.
   *
   * BUG-2508. The only pre-existing endpoint for this
   * (`/integrations/attendance/employees/:employeeId/work-sites`) is gated on
   * `attendanceDevices.read`, a device-management permission an ordinary
   * employee does not and should not hold merely to fill in a dropdown. This
   * is deliberately narrower: always the caller's own employee record, gated
   * on the same permission set that already lets them create a correction —
   * nothing new to grant, and nobody can read another employee's sites
   * through it.
   */
  async listMyWorkSites(currentUser: AuthenticatedUser) {
    if (!this.canCreateAttendanceCorrection(currentUser)) {
      throw new ForbiddenException(
        'You do not have permission to request attendance corrections.',
      );
    }

    const employee = await this.getCurrentEmployee(currentUser);
    const sites = await this.policyResolver.resolveAuthorizedWorkSiteOptions(
      currentUser.tenantId,
      employee.id,
    );

    return { items: sites };
  }

  async createCorrectionRequest(
    currentUser: AuthenticatedUser,
    dto: CreateAttendanceCorrectionRequestDto,
  ) {
    if (!this.canCreateAttendanceCorrection(currentUser)) {
      throw new ForbiddenException(
        'You do not have permission to request attendance corrections.',
      );
    }

    const employee = await this.getCurrentEmployee(currentUser);
    const attendanceEntry = dto.attendanceEntryId
      ? await this.getAuthorizedAttendanceEntry(
          currentUser,
          dto.attendanceEntryId,
          false,
        )
      : null;

    if (attendanceEntry && attendanceEntry.employeeId !== employee.id) {
      throw new ForbiddenException(
        'You can only request corrections for your own attendance records.',
      );
    }

    const requestedCheckInAtUtc = dto.requestedCheckInAtUtc
      ? new Date(dto.requestedCheckInAtUtc)
      : null;
    const requestedCheckOutAtUtc = dto.requestedCheckOutAtUtc
      ? new Date(dto.requestedCheckOutAtUtc)
      : null;

    const isOvertimeApproval =
      dto.correctionType === AttendanceCorrectionType.OVERTIME_APPROVAL;

    if (isOvertimeApproval) {
      // Approving overtime does not change WHEN someone worked, so it takes
      // minutes rather than timestamps.
      if (!dto.requestedOvertimeMinutes) {
        throw new BadRequestException(
          'The number of overtime minutes is required for an overtime approval request.',
        );
      }
    } else if (!requestedCheckInAtUtc && !requestedCheckOutAtUtc) {
      throw new BadRequestException(
        'A requested check-in or check-out timestamp is required.',
      );
    }

    // HYBRID describes a whole day made of differing sessions, so it is
    // meaningless as the mode of a single correction.
    if (dto.requestedWorkMode === EmployeeWorkMode.HYBRID) {
      throw new BadRequestException(
        'Hybrid is how a whole day is described, not a single work period. Request office, remote or field.',
      );
    }

    if (dto.requestedWorkSiteId) {
      const workSite = await this.prisma.location.findFirst({
        where: { id: dto.requestedWorkSiteId, tenantId: currentUser.tenantId },
        select: { id: true },
      });
      if (!workSite) {
        throw new BadRequestException('That work site could not be found.');
      }
    }

    // The day being corrected: explicit where given, else the entry it points
    // at. A wholly missing day has no entry, which is the case this covers.
    const attendanceDate = dto.attendanceDate
      ? new Date(`${dto.attendanceDate}T00:00:00.000Z`)
      : (attendanceEntry?.date ?? null);

    if (
      requestedCheckInAtUtc &&
      requestedCheckOutAtUtc &&
      requestedCheckOutAtUtc < requestedCheckInAtUtc
    ) {
      throw new BadRequestException(
        'Requested check-out cannot be earlier than requested check-in.',
      );
    }

    const now = new Date();
    const requestNumber = await this.nextCorrectionRequestNumber(
      currentUser.tenantId,
    );
    let workflowEnqueued = false;
    const request = await this.prisma.$transaction(async (tx) => {
      const created = await tx.attendanceCorrectionRequest.create({
        data: {
          tenantId: currentUser.tenantId,
          attendanceEntryId: attendanceEntry?.id ?? null,
          employeeId: employee.id,
          requestedByUserId: currentUser.userId,
          requestNumber,
          correctionType: dto.correctionType,
          originalCheckInAtUtc: attendanceEntry?.checkIn ?? null,
          originalCheckOutAtUtc: attendanceEntry?.checkOut ?? null,
          requestedCheckInAtUtc,
          requestedCheckOutAtUtc,
          attendanceDate,
          requestedWorkMode: dto.requestedWorkMode ?? null,
          requestedWorkSiteId: dto.requestedWorkSiteId ?? null,
          requestedOvertimeMinutes: dto.requestedOvertimeMinutes ?? null,
          isWebFallback: Boolean(dto.fallbackReason),
          fallbackReason: normalizeOptionalText(dto.fallbackReason),
          reason: dto.reason.trim(),
          // Always pending, whatever the client sent. Approval state is never a
          // field a requester supplies.
          status: AttendanceCorrectionStatus.PENDING_APPROVAL,
          submittedAtUtc: now,
        },
        include: attendanceCorrectionInclude,
      });
      // WP-03.S6: the workflow event commits with the request, or not at all.
      workflowEnqueued =
        await this.notificationsService.enqueueWorkflowEventInTransaction(
          tx,
          this.buildCorrectionSubmittedEvent(created, currentUser),
        );
      return created;
    });

    await this.syncGenericAttendanceCorrectionApproval(
      request,
      currentUser,
      ApprovalActionType.SUBMITTED,
    );
    await this.emitAttendanceCorrectionSubmitted(
      request,
      currentUser,
      workflowEnqueued,
    );

    await this.auditService.log({
      tenantId: currentUser.tenantId,
      actorUserId: currentUser.userId,
      action: 'attendance.correction.submitted',
      entityType: 'AttendanceCorrectionRequest',
      entityId: request.id,
      afterSnapshot: {
        requestNumber: request.requestNumber,
        correctionType: request.correctionType,
        attendanceEntryId: request.attendanceEntryId,
      },
    });

    return {
      item: await this.mapCorrectionRequest(currentUser, request, true),
    };
  }

  async approveCorrectionRequest(
    currentUser: AuthenticatedUser,
    id: string,
    dto: AttendanceCorrectionActionDto,
  ) {
    return this.actionCorrectionRequest(currentUser, id, 'approve', dto);
  }

  async rejectCorrectionRequest(
    currentUser: AuthenticatedUser,
    id: string,
    dto: AttendanceCorrectionActionDto,
  ) {
    return this.actionCorrectionRequest(currentUser, id, 'reject', dto);
  }

  /**
   * Lets the person who filed a correction take it back.
   *
   * BUG-2573. Scoped deliberately narrow, per the record's own open decisions:
   *
   *   - who may cancel: the REQUESTER ONLY, not HR and not the assigned
   *     approver — separation of duties runs both ways, and letting an
   *     approver "cancel" what they cannot approve or reject would be the same
   *     workaround `assertCanActionCorrection` exists to close.
   *   - when: only while `PENDING_APPROVAL`. There is no partial-decision
   *     state in this single-step approval, so that is also "before anyone has
   *     acted on it".
   *   - what happens to the approval record: closed alongside it. The generic
   *     approval sync (`syncGenericAttendanceCorrectionApproval`) already maps
   *     `CANCELLED` on every one of its three status enums — it was built
   *     anticipating this path and never wired to a route.
   *   - is the approver told: yes, the same way they are told about an
   *     approval or a rejection.
   */
  async cancelCorrectionRequest(
    currentUser: AuthenticatedUser,
    id: string,
    dto: AttendanceCorrectionCancelDto,
  ) {
    const request = await this.findCorrectionRequestForUser(currentUser, id);

    if (request.requestedByUserId !== currentUser.userId) {
      throw new ForbiddenException(
        'Only the person who filed a correction request may withdraw it.',
      );
    }

    if (request.status !== AttendanceCorrectionStatus.PENDING_APPROVAL) {
      throw new ConflictException(
        'Only a pending attendance correction request can be withdrawn.',
      );
    }

    let workflowEnqueued = false;
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.attendanceCorrectionRequest.update({
        where: { id: request.id },
        data: {
          status: AttendanceCorrectionStatus.CANCELLED,
          actionedByUserId: currentUser.userId,
          actionComment: dto.comment?.trim() || null,
        },
      });

      const cancelled = await tx.attendanceCorrectionRequest.findFirstOrThrow({
        where: { id: request.id, tenantId: currentUser.tenantId },
        include: attendanceCorrectionInclude,
      });
      // WP-03.S6: the workflow event commits with the withdrawal, or not at all.
      const event = this.buildCorrectionCancelledEvent(cancelled, currentUser);
      if (event) {
        workflowEnqueued =
          await this.notificationsService.enqueueWorkflowEventInTransaction(
            tx,
            event,
          );
      }
      return cancelled;
    });

    await this.syncGenericAttendanceCorrectionApproval(
      updated,
      currentUser,
      ApprovalActionType.CANCELLED,
      dto.comment,
    );
    await this.emitAttendanceCorrectionCancelled(
      updated,
      currentUser,
      workflowEnqueued,
    );

    await this.auditService.log({
      tenantId: currentUser.tenantId,
      actorUserId: currentUser.userId,
      action: 'attendance.correction.cancelled',
      entityType: 'AttendanceCorrectionRequest',
      entityId: updated.id,
      beforeSnapshot: { status: request.status },
      afterSnapshot: { status: updated.status },
    });

    // A cancelled request was never applied — `loadApprovedAdjustments` only
    // ever reads `status: 'APPROVED'` — so there is nothing for reconciliation
    // to undo. No queue write here, unlike approve/reject.

    return {
      item: await this.mapCorrectionRequest(currentUser, updated, true),
    };
  }

  async listTeamAttendance(
    currentUser: AuthenticatedUser,
    query: AttendanceQueryDto,
  ) {
    const canManageAll = this.canReadAttendanceBeyondTeam(currentUser);
    const scope = query.scope ?? 'all';
    const employeeIds = canManageAll
      ? await this.resolveAllTenantEmployeeIds(currentUser, query)
      : scope === 'team'
        ? await this.resolveDirectReportEmployeeIds(currentUser, query)
        : await this.resolveReportingHierarchyEmployeeIds(currentUser, query);

    if (employeeIds.length === 0) {
      if (!canManageAll && !this.hasManagerRole(currentUser)) {
        throw new ForbiddenException(
          'You do not have permission to view team attendance.',
        );
      }

      return this.mapAttendanceList([], 0, query, {
        scope: canManageAll ? 'tenant' : scope === 'team' ? 'team' : 'tenant',
        employeeId: query.employeeId ?? null,
        summaryItems: [],
        summaryView: query.view ?? 'week',
        summaryAnchorDate: query.dateFrom ?? currentDateKey(),
      });
    }

    const result = await this.attendanceRepository.findAttendancePage(
      currentUser.tenantId,
      query,
      { employeeId: { in: employeeIds } },
    );
    const summaryItems =
      await this.attendanceRepository.findAttendanceForSummary(
        currentUser.tenantId,
        { ...query, page: 1, pageSize: 5000 },
        { employeeId: { in: employeeIds } },
      );

    return this.mapAttendanceList(result.items, result.total, query, {
      scope: canManageAll ? 'tenant' : scope === 'team' ? 'team' : 'tenant',
      employeeId: query.employeeId ?? null,
      summaryItems,
      summaryView: query.view ?? 'week',
      summaryAnchorDate: query.dateFrom ?? currentDateKey(),
    });
  }

  async getMyAttendanceSummary(
    currentUser: AuthenticatedUser,
    query: AttendanceSummaryQueryDto,
  ) {
    const employee = await this.getCurrentEmployee(currentUser);
    const rangeQuery = summaryQueryToAttendanceQuery(query);
    const items = await this.attendanceRepository.findAttendanceForSummary(
      currentUser.tenantId,
      rangeQuery,
      { employeeId: employee.id },
    );

    return buildSummaryResponse(
      items,
      query.view,
      query.date ?? currentDateKey(),
      {
        scope: 'mine',
      },
    );
  }

  async getTimesheetAttendanceHours(input: {
    tenantId: string;
    employeeId: string;
    periodStart: Date;
    periodEnd: Date;
  }) {
    const entries = await this.attendanceRepository.findAttendanceForSummary(
      input.tenantId,
      {
        dateFrom: input.periodStart.toISOString().slice(0, 10),
        dateTo: input.periodEnd.toISOString().slice(0, 10),
        page: 1,
        pageSize: 100,
      },
      { employeeId: input.employeeId },
    );

    return entries.map((entry) => ({
      attendanceEntryId: entry.id,
      date: entry.date,
      checkIn: entry.checkIn,
      checkOut: entry.checkOut,
      // The reconciled figure wins where the engine produced one.
      //
      // checkOut minus checkIn is not worked time on a day with more than one
      // session: an employee in the office 08:05-12:30 and working remotely
      // 14:00-18:05 worked 8h30m, while the subtraction reports 10h. That
      // difference would flow straight into timesheets and payroll. Legacy rows
      // the engine has never touched keep the original calculation, which is
      // correct for the single-session days they describe.
      hours:
        entry.workedMinutes !== null && entry.workedMinutes !== undefined
          ? round2(entry.workedMinutes / 60)
          : entry.checkIn && entry.checkOut
            ? validDailyAttendanceHours(entry.checkIn, entry.checkOut)
            : 0,
      status: entry.status,
      mode: entry.attendanceMode,
      workScheduleId: entry.workScheduleId,
      shiftId: entry.shiftTemplateId,
    }));
  }

  async getTeamAttendanceSummary(
    currentUser: AuthenticatedUser,
    query: AttendanceSummaryQueryDto,
  ) {
    const canManageAll = this.canReadAttendanceBeyondTeam(currentUser);
    const scope = query.scope ?? 'all';
    const employeeIds = canManageAll
      ? await this.resolveAllTenantEmployeeIds(currentUser, {})
      : scope === 'team'
        ? await this.resolveDirectReportEmployeeIds(currentUser, {})
        : await this.resolveReportingHierarchyEmployeeIds(currentUser, {});

    if (employeeIds.length === 0) {
      if (!canManageAll && !this.hasManagerRole(currentUser)) {
        throw new ForbiddenException(
          'You do not have permission to view team attendance.',
        );
      }

      return buildSummaryResponse(
        [],
        query.view,
        query.date ?? currentDateKey(),
        {
          scope: canManageAll ? 'tenant' : scope === 'team' ? 'team' : 'tenant',
        },
      );
    }

    const rangeQuery = summaryQueryToAttendanceQuery(query);
    const items = await this.attendanceRepository.findAttendanceForSummary(
      currentUser.tenantId,
      rangeQuery,
      { employeeId: { in: employeeIds } },
    );

    return buildSummaryResponse(
      items,
      query.view,
      query.date ?? currentDateKey(),
      {
        scope: canManageAll ? 'tenant' : scope === 'team' ? 'team' : 'tenant',
      },
    );
  }

  /**
   * Attendance is a record of what happened, so it cannot be dated after today.
   *
   * THE TENANT'S TODAY, NOT THE SERVER'S. A tenant in Doha is already on the
   * 30th while a server on UTC is still on the 29th, so comparing against the
   * server clock would refuse a legitimate same-day entry for every tenant east
   * of Greenwich. The comparison therefore runs against the business date in the
   * timezone the rest of the entry was resolved in.
   *
   * The bound is "today", with no tolerance beyond it: a future-dated row flows
   * straight into the absent and exception calculations, the attendance reports
   * and anything downstream that consumes attendance as a payroll input, and a
   * mistyped year is the most ordinary data-entry error there is.
   */
  private assertAttendanceDateIsNotInFuture(
    attendanceDate: Date,
    timezone: string,
  ) {
    const today = businessDateAtUtcMidnight(new Date(), timezone);

    if (attendanceDate.getTime() > today.getTime()) {
      throw new BadRequestException({
        code: 'ATTENDANCE_DATE_IN_FUTURE',
        message: `Attendance cannot be recorded for ${formatBusinessDateKey(
          attendanceDate,
        )} because it is later than ${formatBusinessDateKey(
          today,
        )}, the current date for this tenant.`,
      });
    }
  }

  async createManualEntry(
    currentUser: AuthenticatedUser,
    dto: CreateManualAttendanceEntryDto,
  ) {
    const policy = await this.resolvePolicy(currentUser.tenantId);
    if (!policy.allowManualAdjustments) {
      throw new ForbiddenException(
        'Manual attendance adjustments are disabled in tenant attendance settings.',
      );
    }

    const employee =
      await this.employeesRepository.findHierarchyNodeByIdAndTenant(
        currentUser.tenantId,
        dto.employeeId,
      );

    if (!employee) {
      throw new BadRequestException(
        'Selected employee does not belong to this tenant.',
      );
    }

    const resolvedContext = await this.resolveSelfServiceContext(
      currentUser,
      dto.employeeId,
      parseBusinessDateInput(dto.date),
    );
    const attendanceDate = resolvedContext.attendanceDate;

    this.assertAttendanceDateIsNotInFuture(
      attendanceDate,
      resolvedContext.timezone,
    );

    const existing =
      await this.attendanceRepository.findAttendanceEntryByEmployeeAndDate(
        currentUser.tenantId,
        dto.employeeId,
        attendanceDate,
      );

    if (existing) {
      throw new ConflictException(
        'An attendance entry already exists for this employee on this date.',
      );
    }
    const [officeLocation, shift] = await Promise.all([
      this.validateModeAndLocation(
        currentUser.tenantId,
        dto.attendanceMode,
        policy,
        dto.officeLocationId,
        dto.remoteLatitude,
        dto.remoteLongitude,
      ),
      dto.shiftTemplateId
        ? this.attendanceRepository.findShiftTemplateById(
            currentUser.tenantId,
            dto.shiftTemplateId,
          )
        : Promise.resolve(resolvedContext.shift),
    ]);
    if (!shift) {
      throw new BadRequestException(
        'Selected shift is not active for this tenant.',
      );
    }

    const checkIn = dto.checkInTime
      ? combineDateAndTimeInTimezone(
          attendanceDate,
          dto.checkInTime,
          resolvedContext.timezone,
        )
      : undefined;
    const checkOut = dto.checkOutTime
      ? combineDateAndTimeInTimezone(
          attendanceDate,
          dto.checkOutTime,
          resolvedContext.timezone,
        )
      : undefined;

    if (checkOut && !checkIn) {
      throw new BadRequestException(
        'Check-in time is required when check-out time is provided.',
      );
    }

    if (checkIn && checkOut && checkOut < checkIn) {
      throw new BadRequestException(
        'Check-out time cannot be earlier than check-in time.',
      );
    }

    const lateCheckIn = checkIn
      ? resolveLateCheckIn(resolvedContext.workSchedule, policy, checkIn, shift)
      : { isLate: false, minutesLate: null };
    const lateCheckOut = checkOut
      ? resolveLateCheckOut(
          resolvedContext.workSchedule,
          policy,
          checkOut,
          shift,
        )
      : { isLate: false, minutesLate: null };

    const entry = await this.attendanceRepository.createAttendanceEntry({
      tenantId: currentUser.tenantId,
      employeeId: dto.employeeId,
      workScheduleId: resolvedContext.workSchedule?.id,
      shiftTemplateId: shift.id,
      officeLocationId: officeLocation?.id,
      date: attendanceDate,
      checkIn,
      checkOut,
      attendanceMode: dto.attendanceMode,
      status:
        dto.status ??
        deriveManualStatus(
          checkIn,
          checkOut,
          lateCheckIn.isLate,
          dto.attendanceMode,
        ),
      source: dto.source ?? AttendanceEntrySource.MANUAL,
      checkInNote: normalizeOptionalText(dto.checkInNote),
      checkOutNote: normalizeOptionalText(dto.checkOutNote),
      workSummary: normalizeOptionalText(dto.workSummary),
      notes: dto.adjustmentReason.trim(),
      remoteLatitude: dto.remoteLatitude,
      remoteLongitude: dto.remoteLongitude,
      remoteAddressText: normalizeOptionalText(dto.remoteAddressText),
      isLateCheckIn: lateCheckIn.isLate,
      isLateCheckOut: lateCheckOut.isLate,
      lateCheckInMinutes: lateCheckIn.minutesLate,
      lateCheckOutMinutes: lateCheckOut.minutesLate,
      createdById: currentUser.userId,
      updatedById: currentUser.userId,
    });

    await this.auditService.log({
      tenantId: currentUser.tenantId,
      actorUserId: currentUser.userId,
      action: AUDIT_ACTIONS.ATTENDANCE_MANUAL_CREATED,
      entityType: 'AttendanceEntry',
      entityId: entry.id,
      afterSnapshot: {
        adjustmentReason: dto.adjustmentReason,
        attendanceMode: entry.attendanceMode,
        employeeId: entry.employeeId,
        source: entry.source,
        status: entry.status,
      },
    });

    await this.emitAttendanceExceptionNotificationForStatus(currentUser, entry);

    return this.mapAttendanceEntry(entry, currentUser);
  }

  async updateManualEntry(
    currentUser: AuthenticatedUser,
    entryId: string,
    dto: UpdateManualAttendanceEntryDto,
  ) {
    const policy = await this.resolvePolicy(currentUser.tenantId);
    if (!policy.allowManualAdjustments) {
      throw new ForbiddenException(
        'Manual attendance adjustments are disabled in tenant attendance settings.',
      );
    }

    const existing = await this.attendanceRepository.findAttendanceEntryById(
      currentUser.tenantId,
      entryId,
    );

    if (!existing) {
      throw new NotFoundException('Attendance entry could not be found.');
    }

    const targetEmployeeId = dto.employeeId ?? existing.employeeId;
    const employee =
      await this.employeesRepository.findHierarchyNodeByIdAndTenant(
        currentUser.tenantId,
        targetEmployeeId,
      );

    if (!employee) {
      throw new BadRequestException(
        'Selected employee does not belong to this tenant.',
      );
    }

    const resolvedContext = await this.resolveSelfServiceContext(
      currentUser,
      targetEmployeeId,
      dto.date ? parseBusinessDateInput(dto.date) : existing.date,
    );
    const attendanceDate = dto.date
      ? resolvedContext.attendanceDate
      : existing.date;

    /*
     * Only a submitted date is bounded. An entry that is already stored is left
     * alone: refusing to edit a row someone else created in the future would
     * make the offending record uncorrectable through the product.
     */
    if (dto.date) {
      this.assertAttendanceDateIsNotInFuture(
        attendanceDate,
        resolvedContext.timezone,
      );
    }

    if (
      targetEmployeeId !== existing.employeeId ||
      attendanceDate.getTime() !== existing.date.getTime()
    ) {
      const duplicate =
        await this.attendanceRepository.findAttendanceEntryByEmployeeAndDate(
          currentUser.tenantId,
          targetEmployeeId,
          attendanceDate,
        );

      if (duplicate && duplicate.id !== existing.id) {
        throw new ConflictException(
          'Another attendance entry already exists for this employee on that date.',
        );
      }
    }

    const [officeLocation, shift] = await Promise.all([
      this.validateModeAndLocation(
        currentUser.tenantId,
        dto.attendanceMode ?? existing.attendanceMode,
        policy,
        dto.officeLocationId ?? existing.officeLocationId ?? undefined,
        dto.remoteLatitude ?? existing.remoteLatitude ?? undefined,
        dto.remoteLongitude ?? existing.remoteLongitude ?? undefined,
      ),
      dto.shiftTemplateId
        ? this.attendanceRepository.findShiftTemplateById(
            currentUser.tenantId,
            dto.shiftTemplateId,
          )
        : Promise.resolve(existing.shiftTemplate ?? resolvedContext.shift),
    ]);
    if (!shift) {
      throw new BadRequestException(
        'Selected shift is not active for this tenant.',
      );
    }

    const checkIn = dto.checkInTime
      ? combineDateAndTimeInTimezone(
          attendanceDate,
          dto.checkInTime,
          resolvedContext.timezone,
        )
      : dto.checkInTime === undefined
        ? (existing.checkIn ?? undefined)
        : undefined;
    const checkOut = dto.checkOutTime
      ? combineDateAndTimeInTimezone(
          attendanceDate,
          dto.checkOutTime,
          resolvedContext.timezone,
        )
      : dto.checkOutTime === undefined
        ? (existing.checkOut ?? undefined)
        : undefined;

    if (checkOut && !checkIn) {
      throw new BadRequestException(
        'Check-in time is required when check-out time is provided.',
      );
    }

    if (checkIn && checkOut && checkOut < checkIn) {
      throw new BadRequestException(
        'Check-out time cannot be earlier than check-in time.',
      );
    }

    const lateCheckIn = checkIn
      ? resolveLateCheckIn(resolvedContext.workSchedule, policy, checkIn, shift)
      : { isLate: false, minutesLate: null };
    const lateCheckOut = checkOut
      ? resolveLateCheckOut(
          resolvedContext.workSchedule,
          policy,
          checkOut,
          shift,
        )
      : { isLate: false, minutesLate: null };

    const updated = await this.attendanceRepository.updateAttendanceEntry(
      currentUser.tenantId,
      existing.id,
      {
        employeeId: targetEmployeeId,
        date: attendanceDate,
        checkIn,
        checkOut,
        workScheduleId: resolvedContext.workSchedule?.id,
        shiftTemplateId: shift.id,
        officeLocationId: officeLocation?.id ?? null,
        attendanceMode: dto.attendanceMode ?? existing.attendanceMode,
        status:
          dto.status ??
          deriveManualStatus(
            checkIn,
            checkOut,
            lateCheckIn.isLate,
            dto.attendanceMode ?? existing.attendanceMode,
          ),
        source: dto.source ?? existing.source,
        checkInNote:
          normalizeOptionalText(dto.checkInNote) ?? existing.checkInNote,
        checkOutNote:
          normalizeOptionalText(dto.checkOutNote) ?? existing.checkOutNote,
        workSummary:
          normalizeOptionalText(dto.workSummary) ?? existing.workSummary,
        remoteLatitude: dto.remoteLatitude ?? existing.remoteLatitude,
        remoteLongitude: dto.remoteLongitude ?? existing.remoteLongitude,
        remoteAddressText:
          normalizeOptionalText(dto.remoteAddressText) ??
          existing.remoteAddressText,
        isLateCheckIn: lateCheckIn.isLate,
        isLateCheckOut: lateCheckOut.isLate,
        lateCheckInMinutes: lateCheckIn.minutesLate,
        lateCheckOutMinutes: lateCheckOut.minutesLate,
        notes: dto.adjustmentReason
          ? mergeNotes(existing.notes, dto.adjustmentReason)
          : existing.notes,
        updatedById: currentUser.userId,
      },
    );

    if (!updated) {
      throw new NotFoundException('Attendance entry could not be updated.');
    }

    await this.auditService.log({
      tenantId: currentUser.tenantId,
      actorUserId: currentUser.userId,
      action: AUDIT_ACTIONS.ATTENDANCE_MANUAL_UPDATED,
      entityType: 'AttendanceEntry',
      entityId: updated.id,
      beforeSnapshot: {
        attendanceMode: existing.attendanceMode,
        employeeId: existing.employeeId,
        status: existing.status,
      },
      afterSnapshot: {
        attendanceMode: updated.attendanceMode,
        employeeId: updated.employeeId,
        status: updated.status,
      },
    });

    await this.emitAttendanceCorrectionStatusNotification(currentUser, updated);
    await this.emitAttendanceExceptionNotificationForStatus(
      currentUser,
      updated,
    );

    return this.mapAttendanceEntry(updated, currentUser);
  }

  async overrideAttendanceEntry(
    currentUser: AuthenticatedUser,
    entryId: string,
    dto: OverrideAttendanceEntryDto,
  ) {
    if (!this.canOverrideAttendance(currentUser)) {
      throw new ForbiddenException(
        'You do not have permission to override attendance records.',
      );
    }

    if (!normalizeOptionalText(dto.adjustmentReason)) {
      throw new BadRequestException(
        'Override reason is required when changing attendance records.',
      );
    }

    await this.getAuthorizedAttendanceEntry(currentUser, entryId, true);

    return this.updateManualEntry(currentUser, entryId, {
      ...dto,
      adjustmentReason: `Override: ${dto.adjustmentReason}`,
    });
  }

  private async actionCorrectionRequest(
    currentUser: AuthenticatedUser,
    id: string,
    action: 'approve' | 'reject',
    dto: AttendanceCorrectionActionDto,
  ) {
    const request = await this.findCorrectionRequestForUser(currentUser, id);
    await this.assertCanActionCorrection(currentUser, request, action);

    if (request.status !== AttendanceCorrectionStatus.PENDING_APPROVAL) {
      throw new ConflictException(
        'Only pending attendance correction requests can be actioned.',
      );
    }

    const requestedCheckInAtUtc =
      dto.requestedCheckInAtUtc !== undefined
        ? new Date(dto.requestedCheckInAtUtc)
        : request.requestedCheckInAtUtc;
    const requestedCheckOutAtUtc =
      dto.requestedCheckOutAtUtc !== undefined
        ? new Date(dto.requestedCheckOutAtUtc)
        : request.requestedCheckOutAtUtc;

    if (
      requestedCheckInAtUtc &&
      requestedCheckOutAtUtc &&
      requestedCheckOutAtUtc < requestedCheckInAtUtc
    ) {
      throw new BadRequestException(
        'Requested check-out cannot be earlier than requested check-in.',
      );
    }

    const nextStatus =
      action === 'approve'
        ? AttendanceCorrectionStatus.APPROVED
        : AttendanceCorrectionStatus.REJECTED;
    const now = new Date();

    let workflowEnqueued = false;
    const updated = await this.prisma.$transaction(async (tx) => {
      const requestForAction =
        requestedCheckInAtUtc !== request.requestedCheckInAtUtc ||
        requestedCheckOutAtUtc !== request.requestedCheckOutAtUtc
          ? ({
              ...request,
              requestedCheckInAtUtc,
              requestedCheckOutAtUtc,
            } as AttendanceCorrectionWithRelations)
          : request;

      if (action === 'approve') {
        await this.applyApprovedCorrection(requestForAction, currentUser, tx);
      }

      await tx.attendanceCorrectionRequest.update({
        where: { id: request.id },
        data: {
          requestedCheckInAtUtc,
          requestedCheckOutAtUtc,
          status: nextStatus,
          approvedAtUtc: action === 'approve' ? now : null,
          rejectedAtUtc: action === 'reject' ? now : null,
          actionedByUserId: currentUser.userId,
          actionComment: dto.comment?.trim() || null,
        },
      });

      const actioned = await tx.attendanceCorrectionRequest.findFirstOrThrow({
        where: { id: request.id, tenantId: currentUser.tenantId },
        include: attendanceCorrectionInclude,
      });
      // WP-03.S6: the workflow event commits with the decision, or not at all.
      workflowEnqueued =
        await this.notificationsService.enqueueWorkflowEventInTransaction(
          tx,
          this.buildCorrectionActionedEvent(actioned, currentUser, action),
        );
      return actioned;
    });

    await this.syncGenericAttendanceCorrectionApproval(
      updated,
      currentUser,
      action === 'approve'
        ? ApprovalActionType.APPROVED
        : ApprovalActionType.REJECTED,
      dto.comment,
    );
    await this.emitAttendanceCorrectionActioned(
      updated,
      currentUser,
      action,
      workflowEnqueued,
    );

    await this.auditService.log({
      tenantId: currentUser.tenantId,
      actorUserId: currentUser.userId,
      action:
        action === 'approve'
          ? 'attendance.correction.approved'
          : 'attendance.correction.rejected',
      entityType: 'AttendanceCorrectionRequest',
      entityId: updated.id,
      beforeSnapshot: { status: request.status },
      afterSnapshot: { status: updated.status, actionComment: dto.comment },
    });

    // An approved correction becomes an INPUT to reconciliation, which then
    // rebuilds the day. Nothing here writes an AttendanceDay directly: that
    // would produce a day the engine did not derive, and the next
    // reconciliation would silently disagree with it.
    await this.queueCorrectionReconciliation(currentUser, updated);

    return {
      item: await this.mapCorrectionRequest(currentUser, updated, true),
    };
  }

  /**
   * Queues the corrected day for rebuilding.
   *
   * Rejections queue too: the day may have been reconciled while the request
   * was pending, and letting the engine decide again is cheaper and safer than
   * reasoning about whether it needs to.
   */
  private async queueCorrectionReconciliation(
    currentUser: AuthenticatedUser,
    request: {
      employeeId: string;
      attendanceDate: Date | null;
      attendanceEntryId: string | null;
    },
  ): Promise<void> {
    let attendanceDate = request.attendanceDate;

    if (!attendanceDate && request.attendanceEntryId) {
      const entry = await this.prisma.attendanceEntry.findFirst({
        where: {
          id: request.attendanceEntryId,
          tenantId: currentUser.tenantId,
        },
        select: { date: true },
      });
      attendanceDate = entry?.date ?? null;
    }

    if (!attendanceDate) return;

    try {
      await this.reconciliationQueue.enqueue({
        tenantId: currentUser.tenantId,
        employeeId: request.employeeId,
        attendanceDate,
        reason: 'ATTENDANCE_CORRECTION_ACTIONED',
        requestedById: currentUser.userId,
      });
    } catch (error) {
      // The approval is committed and audited; a failed queue write must not
      // undo it. The day is rebuilt by the next punch or an explicit request.
      AttendanceService.logger.error(
        `Reconciliation could not be queued after a correction was actioned: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }

  private async applyApprovedCorrection(
    request: AttendanceCorrectionWithRelations,
    currentUser: AuthenticatedUser,
    tx: Prisma.TransactionClient,
  ) {
    const checkIn =
      request.requestedCheckInAtUtc ?? request.originalCheckInAtUtc;
    const checkOut =
      request.requestedCheckOutAtUtc ?? request.originalCheckOutAtUtc;

    if (checkIn && checkOut && checkOut < checkIn) {
      throw new BadRequestException(
        'Requested check-out cannot be earlier than requested check-in.',
      );
    }

    /*
     * BUG-2504. Resolved BEFORE any write, so a request this cannot honestly
     * apply is refused rather than partially approved — the acceptance
     * criterion is "updates the mode, or is refused with a stated reason",
     * never "reports success and changes nothing".
     */
    const resolvedMode = resolveApprovedAttendanceMode(
      request.requestedWorkMode,
    );

    if (request.attendanceEntryId) {
      const existing = await tx.attendanceEntry.findFirst({
        where: {
          id: request.attendanceEntryId,
          tenantId: currentUser.tenantId,
        },
      });
      if (!existing) {
        throw new NotFoundException('Attendance entry could not be found.');
      }

      // Approved-but-unset falls back to what the record already had, on both
      // fields — an OVERTIME_APPROVAL or a pure time correction carries
      // neither `requestedWorkMode` nor `requestedWorkSiteId`, and must not
      // clear a site or mode nobody asked to change.
      const attendanceMode = resolvedMode ?? existing.attendanceMode;
      const officeLocationId =
        request.requestedWorkSiteId ?? existing.officeLocationId;

      await tx.attendanceEntry.update({
        where: { id: existing.id },
        data: {
          checkIn,
          checkOut,
          attendanceMode,
          officeLocationId,
          // The mode as APPROVED, not the mode as it was: re-deriving status
          // from `existing.attendanceMode` re-asked the question this
          // approval was supposed to answer (BUG-2504).
          status: deriveManualStatus(
            checkIn ?? undefined,
            checkOut ?? undefined,
            existing.isLateCheckIn,
            attendanceMode,
          ),
          source: AttendanceEntrySource.MANUAL,
          notes: mergeNotes(
            existing.notes,
            `Correction ${request.requestNumber}: ${request.reason}`,
          ),
          updatedById: currentUser.userId,
        },
      });
      return;
    }

    const attendanceDate = toStartOfDay(checkIn ?? checkOut ?? new Date());
    const duplicate = await tx.attendanceEntry.findFirst({
      where: {
        tenantId: currentUser.tenantId,
        employeeId: request.employeeId,
        date: attendanceDate,
      },
      select: { id: true },
    });

    if (duplicate) {
      throw new ConflictException(
        'An attendance entry already exists for the requested correction date.',
      );
    }

    const attendanceMode = resolvedMode ?? AttendanceMode.MANUAL;

    await tx.attendanceEntry.create({
      data: {
        tenantId: currentUser.tenantId,
        employeeId: request.employeeId,
        date: attendanceDate,
        checkIn,
        checkOut,
        attendanceMode,
        officeLocationId: request.requestedWorkSiteId ?? null,
        status: deriveManualStatus(
          checkIn ?? undefined,
          checkOut ?? undefined,
          false,
          attendanceMode,
        ),
        source: AttendanceEntrySource.MANUAL,
        notes: `Correction ${request.requestNumber}: ${request.reason}`,
        createdById: currentUser.userId,
        updatedById: currentUser.userId,
      },
    });
  }

  private async buildCorrectionWhere(
    currentUser: AuthenticatedUser,
    query: AttendanceCorrectionQueryDto,
  ): Promise<Prisma.AttendanceCorrectionRequestWhereInput> {
    const base: Prisma.AttendanceCorrectionRequestWhereInput = {
      tenantId: currentUser.tenantId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.search?.trim()
        ? {
            OR: [
              {
                requestNumber: {
                  contains: query.search.trim(),
                  mode: 'insensitive',
                },
              },
              {
                reason: { contains: query.search.trim(), mode: 'insensitive' },
              },
            ],
          }
        : {}),
    };
    const view = query.view ?? 'mine';
    if (view === 'mine')
      return { ...base, requestedByUserId: currentUser.userId };
    if (view === 'pending') {
      return {
        ...base,
        status: AttendanceCorrectionStatus.PENDING_APPROVAL,
        ...(await this.correctionRelevantScope(currentUser)),
      };
    }
    if (view === 'approved')
      return {
        ...base,
        status: AttendanceCorrectionStatus.APPROVED,
        ...(await this.correctionRelevantScope(currentUser)),
      };
    if (view === 'rejected')
      return {
        ...base,
        status: AttendanceCorrectionStatus.REJECTED,
        ...(await this.correctionRelevantScope(currentUser)),
      };
    if (view === 'team') {
      return { ...base, ...(await this.teamCorrectionScope(currentUser)) };
    }
    return { ...base, ...(await this.correctionRelevantScope(currentUser)) };
  }

  private async correctionRelevantScope(
    currentUser: AuthenticatedUser,
  ): Promise<Prisma.AttendanceCorrectionRequestWhereInput> {
    const permissions = new Set(currentUser.permissionKeys);

    /*
     * `readTeam` used to sit in this branch and return an unrestricted where,
     * which made it a synonym for `manage`: every holder read every correction
     * request in the tenant. Team is the caller's direct reports, which is what
     * the fallback below already expresses, so `readTeam` simply falls through
     * to it now. Tenant-wide stays with `manage` and the tenant attendance
     * managers.
     */
    if (
      this.canManageTenantAttendance(currentUser) ||
      permissions.has('attendance.correction.manage')
    ) {
      return {};
    }

    return {
      OR: [
        { requestedByUserId: currentUser.userId },
        { employee: { manager: { userId: currentUser.userId } } },
      ],
    };
  }

  private async teamCorrectionScope(
    currentUser: AuthenticatedUser,
  ): Promise<Prisma.AttendanceCorrectionRequestWhereInput> {
    // Same correction as correctionRelevantScope: `readTeam` is not tenant-wide.
    if (
      this.canManageTenantAttendance(currentUser) ||
      currentUser.permissionKeys.includes('attendance.correction.manage')
    ) {
      return {};
    }
    return { employee: { manager: { userId: currentUser.userId } } };
  }

  private async findCorrectionRequestForUser(
    currentUser: AuthenticatedUser,
    id: string,
  ) {
    this.assertCanReadCorrections(currentUser);
    const request = await this.prisma.attendanceCorrectionRequest.findFirst({
      where: {
        id,
        tenantId: currentUser.tenantId,
        ...(await this.correctionRelevantScope(currentUser)),
      },
      include: attendanceCorrectionInclude,
    });

    if (!request) {
      throw new NotFoundException(
        'Attendance correction request was not found.',
      );
    }

    return request;
  }

  private async nextCorrectionRequestNumber(tenantId: string) {
    const count = await this.prisma.attendanceCorrectionRequest.count({
      where: { tenantId },
    });
    return `ACR-${String(count + 1).padStart(6, '0')}`;
  }

  private assertCanReadCorrections(currentUser: AuthenticatedUser) {
    const permissions = new Set(currentUser.permissionKeys);
    if (
      this.canManageTenantAttendance(currentUser) ||
      this.hasManagerRole(currentUser) ||
      permissions.has('attendance.correction.read') ||
      permissions.has('attendance.correction.readOwn') ||
      permissions.has('attendance.correction.readTeam') ||
      permissions.has('attendance.correction.approve') ||
      permissions.has('attendance.correction.reject') ||
      permissions.has('attendance.correction.manage')
    ) {
      return;
    }

    throw new ForbiddenException(
      'You do not have permission to read attendance corrections.',
    );
  }

  private async assertCanActionCorrection(
    currentUser: AuthenticatedUser,
    request: AttendanceCorrectionWithRelations,
    action: 'approve' | 'reject',
  ) {
    /*
     * Nobody may action their own request, which is the same rule leave already
     * applies in canOverrideLeaveDecision. It is checked before any permission
     * or role path because it is not a capability question: holding
     * attendance.correction.approve is what the manager role grants, so without
     * this a manager could file a correction rewriting their own attendance and
     * overtime and immediately approve it.
     *
     * Both identities are barred. requestedByUserId covers the submitter,
     * including a proxy submission filed on someone else's behalf, and
     * employee.userId covers the person whose attendance would change, so a
     * correction cannot be waved through by either party to it.
     */
    if (
      request.requestedByUserId === currentUser.userId ||
      request.employee.userId === currentUser.userId
    ) {
      throw new ForbiddenException(
        'You cannot approve or reject your own attendance correction request.',
      );
    }

    if (this.canActionAttendanceCorrection(currentUser, request, action)) {
      return;
    }

    const assignment = await this.prisma.approvalAssignment.findFirst({
      where: {
        tenantId: currentUser.tenantId,
        status: ApprovalAssignmentStatus.PENDING,
        assignedToUserId: currentUser.userId,
        approvalRequest: {
          moduleKey: 'attendance',
          entityType: 'attendanceCorrectionRequest',
          entityId: request.id,
        },
      },
      select: { id: true },
    });

    if (!assignment) {
      throw new ForbiddenException(
        'Only the assigned approver can action this correction request.',
      );
    }
  }

  private canCreateAttendanceCorrection(currentUser: AuthenticatedUser) {
    const permissions = new Set(currentUser.permissionKeys);
    return (
      permissions.has('attendance.correction.create') ||
      permissions.has('attendance.read') ||
      permissions.has('attendance.read.own') ||
      permissions.has('attendance.read.team') ||
      permissions.has('attendance.read.all')
    );
  }

  private canActionAttendanceCorrection(
    currentUser: AuthenticatedUser,
    request: AttendanceCorrectionWithRelations,
    action: 'approve' | 'reject',
  ) {
    const permission =
      action === 'approve'
        ? 'attendance.correction.approve'
        : 'attendance.correction.reject';
    return (
      this.canManageTenantAttendance(currentUser) ||
      currentUser.permissionKeys.includes('attendance.correction.manage') ||
      currentUser.permissionKeys.includes(permission) ||
      request.employee.manager?.userId === currentUser.userId
    );
  }

  private async syncGenericAttendanceCorrectionApproval(
    request: AttendanceCorrectionWithRelations,
    currentUser: AuthenticatedUser,
    actionType: ApprovalActionType,
    comment?: string,
  ) {
    const approverUserId = request.employee.manager?.userId ?? null;
    const genericStatus = mapCorrectionApprovalStatus(request.status);
    const dueAtUtc = await this.resolveCorrectionDueAtUtc(currentUser.tenantId);
    const approval = await this.prisma.approvalRequest.upsert({
      where: {
        tenantId_moduleKey_entityType_entityId: {
          tenantId: currentUser.tenantId,
          moduleKey: 'attendance',
          entityType: 'attendanceCorrectionRequest',
          entityId: request.id,
        },
      },
      create: {
        tenantId: currentUser.tenantId,
        moduleKey: 'attendance',
        entityType: 'attendanceCorrectionRequest',
        entityId: request.id,
        requestNumber: request.requestNumber,
        title: `${request.requestNumber} - ${formatEmployeeName(request.employee)}`,
        submittedByUserId: request.requestedByUserId,
        submittedForEmployeeId: request.employeeId,
        status: genericStatus,
        createdAtUtc: request.createdAtUtc,
        submittedAtUtc: request.submittedAtUtc,
        completedAtUtc:
          genericStatus === ApprovalRequestStatus.PENDING
            ? null
            : (request.approvedAtUtc ?? request.rejectedAtUtc ?? new Date()),
        metadata: { source: 'attendance-correction' },
      },
      update: {
        status: genericStatus,
        completedAtUtc:
          genericStatus === ApprovalRequestStatus.PENDING
            ? null
            : (request.approvedAtUtc ?? request.rejectedAtUtc ?? new Date()),
      },
    });

    const step = await this.prisma.approvalStep.upsert({
      where: {
        approvalRequestId_stepOrder: {
          approvalRequestId: approval.id,
          stepOrder: 1,
        },
      },
      create: {
        tenantId: currentUser.tenantId,
        approvalRequestId: approval.id,
        stepOrder: 1,
        stepName: 'Manager review',
        approverResolverType:
          NotificationRecipientResolverType.REPORTING_MANAGER,
        status: mapCorrectionStepStatus(request.status),
        startedAtUtc: request.submittedAtUtc ?? request.createdAtUtc,
        dueAtUtc,
        completedAtUtc: request.approvedAtUtc ?? request.rejectedAtUtc,
        slaStatus: dueAtUtc ? SlaStatus.ON_TRACK : SlaStatus.NOT_APPLICABLE,
        metadata: { attendanceCorrectionRequestId: request.id },
      },
      update: {
        status: mapCorrectionStepStatus(request.status),
        dueAtUtc,
        completedAtUtc: request.approvedAtUtc ?? request.rejectedAtUtc,
        slaStatus: dueAtUtc ? SlaStatus.ON_TRACK : SlaStatus.NOT_APPLICABLE,
      },
    });

    if (approverUserId) {
      await this.prisma.approvalAssignment.upsert({
        where: {
          id:
            (
              await this.prisma.approvalAssignment.findFirst({
                where: {
                  tenantId: currentUser.tenantId,
                  approvalStepId: step.id,
                  assignedToUserId: approverUserId,
                },
                select: { id: true },
              })
            )?.id ?? '__new_assignment__',
        },
        create: {
          tenantId: currentUser.tenantId,
          approvalRequestId: approval.id,
          approvalStepId: step.id,
          assignedToUserId: approverUserId,
          status: mapCorrectionAssignmentStatus(request.status),
          assignedAtUtc: request.submittedAtUtc ?? request.createdAtUtc,
          actionedAtUtc: request.approvedAtUtc ?? request.rejectedAtUtc,
          metadata: { attendanceCorrectionRequestId: request.id },
        },
        update: {
          status: mapCorrectionAssignmentStatus(request.status),
          actionedAtUtc: request.approvedAtUtc ?? request.rejectedAtUtc,
        },
      });
    }

    await this.prisma.approvalRequest.update({
      where: { id: approval.id },
      data: { currentStepId: step.id },
    });

    await this.prisma.approvalAction.create({
      data: {
        tenantId: currentUser.tenantId,
        approvalRequestId: approval.id,
        approvalStepId: step.id,
        actionType,
        actionByUserId: currentUser.userId,
        comment: comment?.trim() || null,
        actionAtUtc: new Date(),
        actionTimeZone: null,
        metadata: { source: 'attendance-correction' },
      },
    });

    if (dueAtUtc) {
      await this.prisma.slaTracking.upsert({
        where: {
          tenantId_targetType_targetId: {
            tenantId: currentUser.tenantId,
            targetType: SlaTargetType.APPROVAL_STEP,
            targetId: step.id,
          },
        },
        create: {
          tenantId: currentUser.tenantId,
          targetType: SlaTargetType.APPROVAL_STEP,
          targetId: step.id,
          dueAtUtc,
          metadata: { source: 'attendance-correction' },
        },
        update: {
          dueAtUtc,
          completedAtUtc:
            request.status === AttendanceCorrectionStatus.PENDING_APPROVAL
              ? null
              : new Date(),
          status:
            request.status === AttendanceCorrectionStatus.PENDING_APPROVAL
              ? SlaStatus.ON_TRACK
              : SlaStatus.NOT_APPLICABLE,
        },
      });
    }
  }

  private async resolveCorrectionDueAtUtc(tenantId: string) {
    const rule = await this.prisma.slaRule.findFirst({
      where: {
        tenantId,
        targetType: SlaTargetType.APPROVAL_STEP,
        targetStatus: 'PENDING',
        enabled: true,
        slaPolicy: { moduleKey: 'attendance', enabled: true },
      },
      orderBy: { durationMinutes: 'asc' },
    });

    if (!rule) return null;

    return new Date(Date.now() + rule.durationMinutes * 60_000);
  }

  private emitAttendanceCorrectionSubmitted(
    request: AttendanceCorrectionWithRelations,
    currentUser: AuthenticatedUser,
    workflowEnqueued = false,
  ) {
    return this.notificationsService.emit({
      ...this.buildCorrectionSubmittedEvent(request, currentUser),
      workflowEnqueued,
    });
  }

  private buildCorrectionSubmittedEvent(
    request: AttendanceCorrectionWithRelations,
    currentUser: AuthenticatedUser,
  ) {
    const approverUserId = request.employee.manager?.userId ?? null;
    return buildWiredWorkflowEvent('ATTENDANCE_CORRECTION_SUBMITTED_APPROVER', {
      tenantId: currentUser.tenantId,
      actorUserId: currentUser.userId,
      relatedEntityId: request.id,
      // A request is submitted once.
      transitionId: workflowTransitionId('submitted', request.id),
      relatedRecordNumber: request.requestNumber,
      metadata: {
        employeeId: request.employeeId,
        employeeName: formatEmployeeName(request.employee),
        correctionRequestId: request.id,
        correctionType: request.correctionType,
        approvalAssigneeUserIds: approverUserId ? [approverUserId] : [],
        eventAtUtc: new Date().toISOString(),
        targetUrl: `/attendance/corrections/${request.id}`,
      },
    });
  }

  private emitAttendanceCorrectionActioned(
    request: AttendanceCorrectionWithRelations,
    currentUser: AuthenticatedUser,
    action: 'approve' | 'reject',
    workflowEnqueued = false,
  ) {
    return this.notificationsService.emit({
      ...this.buildCorrectionActionedEvent(request, currentUser, action),
      workflowEnqueued,
    });
  }

  private buildCorrectionActionedEvent(
    request: AttendanceCorrectionWithRelations,
    currentUser: AuthenticatedUser,
    action: 'approve' | 'reject',
  ) {
    return buildWiredWorkflowEvent(
      action === 'approve'
        ? 'ATTENDANCE_CORRECTION_APPROVED_EMPLOYEE'
        : 'ATTENDANCE_CORRECTION_REJECTED_EMPLOYEE',
      {
        tenantId: currentUser.tenantId,
        actorUserId: currentUser.userId,
        relatedEntityId: request.id,
        // A request is decided once.
        transitionId: workflowTransitionId(action, request.id),
        relatedRecordNumber: request.requestNumber,
        metadata: {
          employeeId: request.employeeId,
          employeeName: formatEmployeeName(request.employee),
          correctionRequestId: request.id,
          correctionType: request.correctionType,
          eventAtUtc: new Date().toISOString(),
          targetUrl: `/attendance/corrections/${request.id}`,
        },
      },
    );
  }

  /**
   * BUG-2573. The approver — the manager who would otherwise be left waiting
   * on a request that will now never be actioned — is told it was withdrawn,
   * the same way they would be told it was approved or rejected.
   */
  private emitAttendanceCorrectionCancelled(
    request: AttendanceCorrectionWithRelations,
    currentUser: AuthenticatedUser,
    workflowEnqueued = false,
  ) {
    const event = this.buildCorrectionCancelledEvent(request, currentUser);
    if (!event) return Promise.resolve();
    return this.notificationsService.emit({ ...event, workflowEnqueued });
  }

  private buildCorrectionCancelledEvent(
    request: AttendanceCorrectionWithRelations,
    currentUser: AuthenticatedUser,
  ) {
    const approverUserId = request.employee.manager?.userId ?? null;
    if (!approverUserId) return null;

    return buildWiredWorkflowEvent('ATTENDANCE_CORRECTION_CANCELLED_APPROVER', {
      tenantId: currentUser.tenantId,
      actorUserId: currentUser.userId,
      relatedEntityId: request.id,
      // A request is withdrawn once.
      transitionId: workflowTransitionId('cancelled', request.id),
      relatedRecordNumber: request.requestNumber,
      metadata: {
        employeeId: request.employeeId,
        employeeName: formatEmployeeName(request.employee),
        correctionRequestId: request.id,
        correctionType: request.correctionType,
        approvalAssigneeUserIds: [approverUserId],
        eventAtUtc: new Date().toISOString(),
        targetUrl: `/attendance/corrections/${request.id}`,
      },
    });
  }

  private async mapCorrectionRequest(
    currentUser: AuthenticatedUser,
    request: AttendanceCorrectionWithRelations,
    includeApproval = false,
  ) {
    const approval = includeApproval
      ? await this.prisma.approvalRequest.findFirst({
          where: {
            tenantId: currentUser.tenantId,
            moduleKey: 'attendance',
            entityType: 'attendanceCorrectionRequest',
            entityId: request.id,
          },
          include: {
            steps: {
              include: {
                assignments: {
                  include: {
                    assignedToUser: {
                      select: {
                        id: true,
                        firstName: true,
                        lastName: true,
                        email: true,
                      },
                    },
                    assignedToRole: {
                      select: { id: true, name: true, key: true },
                    },
                  },
                },
                actions: {
                  include: {
                    actionByUser: {
                      select: {
                        id: true,
                        firstName: true,
                        lastName: true,
                        email: true,
                      },
                    },
                  },
                  orderBy: { actionAtUtc: 'asc' },
                },
              },
              orderBy: { stepOrder: 'asc' },
            },
            actions: {
              include: {
                actionByUser: {
                  select: {
                    id: true,
                    firstName: true,
                    lastName: true,
                    email: true,
                  },
                },
              },
              orderBy: { actionAtUtc: 'asc' },
            },
          },
        })
      : null;
    const canAct =
      request.status === AttendanceCorrectionStatus.PENDING_APPROVAL &&
      (await this.canCurrentUserActionCorrection(currentUser, request));

    /*
     * BUG-2508's second half. `requestedWorkSiteId` has no relation on the
     * model — it is validated against `Location` at creation
     * (createCorrectionRequest) and stored as a bare id — so the manager's
     * "What changed" diff had a name for the entry's CURRENT site
     * (`attendanceEntry.officeLocation`, already included) but only a raw
     * UUID for the site being REQUESTED. Resolved here, once, rather than in
     * the frontend, because the frontend has no route to look up a location
     * by id outside this response.
     */
    const requestedWorkSiteName = request.requestedWorkSiteId
      ? ((
          await this.prisma.location.findFirst({
            where: {
              id: request.requestedWorkSiteId,
              tenantId: currentUser.tenantId,
            },
            select: { name: true },
          })
        )?.name ?? null)
      : null;

    return {
      ...request,
      requestedWorkSiteName,
      employeeName: formatEmployeeName(request.employee),
      canEdit:
        canAct &&
        this.canActionAttendanceCorrection(currentUser, request, 'approve'),
      canApprove:
        canAct &&
        this.canActionAttendanceCorrection(currentUser, request, 'approve'),
      canReject:
        canAct &&
        this.canActionAttendanceCorrection(currentUser, request, 'reject'),
      // BUG-2573. Deliberately independent of `canAct`: `canAct` answers
      // "may this viewer approve or reject", which the requester must always
      // fail (separation of duties). Withdrawing is the opposite party's
      // action on the opposite condition — only the requester, only pending.
      canCancel:
        request.status === AttendanceCorrectionStatus.PENDING_APPROVAL &&
        request.requestedByUserId === currentUser.userId,
      approval,
      relatedRecordUrl: `/attendance/corrections/${request.id}`,
    };
  }

  private async canCurrentUserActionCorrection(
    currentUser: AuthenticatedUser,
    request: AttendanceCorrectionWithRelations,
  ) {
    /*
     * BUG-2560. The same party check `assertCanActionCorrection` opens with, and
     * for the same reason — separation of duties is not a capability question,
     * so it has to be asked before any permission or assignment path.
     *
     * It was missing here, which made this read model a copy of the write path
     * minus its most important rule: the one BUG-0002 was raised to add.
     * `canApprove`, `canReject` and `canEdit` therefore came back `true` for the
     * requester, the detail page drew Approve and Reject for them, and pressing
     * either returned 403. Verified on production at `fba846d1`.
     *
     * The write path was never wrong. Only the answer the screen was given was.
     */
    if (
      request.requestedByUserId === currentUser.userId ||
      request.employee.userId === currentUser.userId
    ) {
      return false;
    }

    if (
      this.canActionAttendanceCorrection(currentUser, request, 'approve') ||
      this.canActionAttendanceCorrection(currentUser, request, 'reject')
    ) {
      return true;
    }

    const assignment = await this.prisma.approvalAssignment.findFirst({
      where: {
        tenantId: currentUser.tenantId,
        status: ApprovalAssignmentStatus.PENDING,
        assignedToUserId: currentUser.userId,
        approvalRequest: {
          moduleKey: 'attendance',
          entityType: 'attendanceCorrectionRequest',
          entityId: request.id,
        },
      },
      select: { id: true },
    });
    return Boolean(assignment);
  }

  private emitAttendanceCorrectionStatusNotification(
    currentUser: AuthenticatedUser,
    entry: AttendanceEntryWithRelations,
  ) {
    return this.notificationsService.emit({
      tenantId: currentUser.tenantId,
      eventKey: 'attendance.correction.updated.employee',
      moduleKey: 'attendance',
      actorUserId: currentUser.userId,
      relatedEntityType: 'attendanceRecord',
      relatedEntityId: entry.id,
      relatedRecordNumber: formatAttendanceRecordNumber(entry),
      metadata: {
        employeeId: entry.employeeId,
        employeeName: formatEmployeeName(entry.employee),
        attendanceDate: entry.date.toISOString(),
        attendanceStatus: entry.status,
        eventAtUtc: new Date().toISOString(),
        targetUrl: `/attendance?recordId=${encodeURIComponent(entry.id)}`,
      },
    });
  }

  private async emitAttendanceExceptionNotificationForStatus(
    currentUser: AuthenticatedUser,
    entry: AttendanceEntryWithRelations,
  ) {
    const exceptionType = resolveAttendanceExceptionType(entry);
    if (!exceptionType) return;

    await this.emitAttendanceExceptionNotification(
      currentUser,
      entry,
      exceptionType,
    );
  }

  private emitAttendanceExceptionNotification(
    currentUser: AuthenticatedUser,
    entry: AttendanceEntryWithRelations,
    exceptionType:
      | 'late_check_in'
      | 'missing_checkout'
      | 'absence_without_leave',
  ) {
    return this.notificationsService.emit({
      tenantId: currentUser.tenantId,
      eventKey: 'attendance.exception.detected.manager',
      moduleKey: 'attendance',
      actorUserId: currentUser.userId,
      relatedEntityType: 'attendanceRecord',
      relatedEntityId: entry.id,
      relatedRecordNumber: formatAttendanceRecordNumber(entry),
      metadata: {
        employeeId: entry.employeeId,
        employeeName: formatEmployeeName(entry.employee),
        exceptionType,
        attendanceDate: entry.date.toISOString(),
        attendanceStatus: entry.status,
        eventAtUtc: new Date().toISOString(),
        targetUrl: `/attendance/team?recordId=${encodeURIComponent(entry.id)}`,
      },
    });
  }

  async exportAttendance(
    currentUser: AuthenticatedUser,
    query: AttendanceQueryDto,
  ) {
    const canManageAll = this.canManageTenantAttendance(currentUser);
    const employeeIds = canManageAll
      ? await this.resolveAllTenantEmployeeIds(currentUser, query)
      : await this.resolveDirectReportEmployeeIds(currentUser, query);

    if (employeeIds.length === 0) {
      return {
        fileName: buildExportFileName(query),
        csv: buildAttendanceCsv([]),
      };
    }

    const items = await this.attendanceRepository.findAttendanceForSummary(
      currentUser.tenantId,
      {
        ...query,
        page: 1,
        pageSize: 5000,
      },
      { employeeId: { in: employeeIds } },
    );

    return {
      fileName: buildExportFileName(query),
      csv: buildAttendanceCsv(
        items.map((item) => this.mapAttendanceEntry(item)),
      ),
    };
  }

  /**
   * Header-only CSV for the import action.
   *
   * The columns are exactly the keys importRow reads, so a file produced from
   * this template round-trips through the importer without silently dropping
   * values into columns nothing consumes.
   */
  exportAttendanceTemplate(): CsvFile {
    return buildCsvTemplate(
      'attendance-import-template.csv',
      ATTENDANCE_IMPORT_TEMPLATE_COLUMNS,
    );
  }

  async importAttendance(
    currentUser: AuthenticatedUser,
    dto: ImportAttendanceDto,
    file: UploadedFile | undefined,
  ) {
    const validatedFile = validateImportFile(file);
    const batch = await this.attendanceRepository.createImportBatch({
      tenantId: currentUser.tenantId,
      fileName: validatedFile.originalname,
      sourceLabel: normalizeOptionalText(dto.sourceLabel),
      status: AttendanceImportBatchStatus.PROCESSING,
      importedByUserId: currentUser.userId,
      importedAt: new Date(),
    });

    const employees = await this.employeesRepository.findByTenant(
      currentUser.tenantId,
      {
        page: 1,
        pageSize: 1000,
        search: undefined,
        employmentStatus: undefined,
        reportingManagerEmployeeId: undefined,
      },
    );

    const employeeByCode = new Map(
      employees.items.map((employee) => [
        employee.employeeCode.toLowerCase(),
        employee,
      ]),
    );
    const employeeByEmail = new Map(
      employees.items
        .filter((employee) => employee.email)
        .map((employee) => [employee.email!.toLowerCase(), employee]),
    );

    const rows = parseCsv(validatedFile.buffer.toString('utf8'));
    const rowErrors: Array<{ row: number; message: string }> = [];
    let successCount = 0;

    /*
     * Resolved once for the whole file rather than per row. The import already
     * builds its timestamps from the tenant-level clock (`combineDateAndTime`
     * takes no zone), so the same tenant-level zone is what the future-date
     * bound has to be measured against for the two to agree.
     */
    const importTimezone =
      await this.configurationResolverService.resolveTimezone({
        tenantId: currentUser.tenantId,
        module: 'attendance',
        effectiveDate: new Date(),
      });

    for (const row of rows) {
      try {
        await this.importRow(
          currentUser,
          batch.id,
          row,
          employeeByCode,
          employeeByEmail,
          importTimezone,
        );
        successCount += 1;
      } catch (error) {
        rowErrors.push({
          row: row.rowNumber,
          message: error instanceof Error ? error.message : 'Invalid row.',
        });
      }
    }

    const failedCount = rowErrors.length;
    await this.attendanceRepository.updateImportBatch(
      currentUser.tenantId,
      batch.id,
      {
        status:
          failedCount === 0
            ? AttendanceImportBatchStatus.COMPLETED
            : successCount > 0
              ? AttendanceImportBatchStatus.PARTIAL
              : AttendanceImportBatchStatus.FAILED,
        totalRows: rows.length,
        successCount,
        failedCount,
        errorSummary:
          rowErrors.length > 0
            ? rowErrors
                .slice(0, 10)
                .map((item) => `Row ${item.row}: ${item.message}`)
                .join('\n')
            : null,
      },
    );

    await this.auditService.log({
      tenantId: currentUser.tenantId,
      actorUserId: currentUser.userId,
      action: 'attendance.imported',
      entityType: 'AttendanceImportBatch',
      entityId: batch.id,
      afterSnapshot: {
        failedCount,
        fileName: batch.fileName,
        successCount,
        totalRows: rows.length,
      },
    });

    return {
      batchId: batch.id,
      fileName: batch.fileName,
      totalRows: rows.length,
      successCount,
      failedCount,
      rowErrors,
    };
  }

  async listIntegrationConfigs(currentUser: AuthenticatedUser) {
    const integrations =
      await this.attendanceRepository.listAttendanceIntegrations(
        currentUser.tenantId,
      );

    return integrations.map((integration) => ({
      id: integration.id,
      name: integration.name,
      integrationType: integration.integrationType,
      description: integration.description,
      endpointUrl: integration.endpointUrl,
      username: integration.username,
      configJson: integration.configJson,
      isActive: integration.isActive,
      createdAt: integration.createdAt,
      updatedAt: integration.updatedAt,
    }));
  }

  async createIntegrationConfig(
    currentUser: AuthenticatedUser,
    dto: CreateAttendanceIntegrationDto,
  ) {
    const integration =
      await this.attendanceRepository.createAttendanceIntegration({
        tenantId: currentUser.tenantId,
        name: dto.name.trim(),
        integrationType: dto.integrationType,
        description: normalizeOptionalText(dto.description),
        endpointUrl: normalizeOptionalText(dto.endpointUrl),
        username: normalizeOptionalText(dto.username),
        configJson: normalizeOptionalText(dto.configJson),
        createdById: currentUser.userId,
        updatedById: currentUser.userId,
      });

    await this.auditService.log({
      tenantId: currentUser.tenantId,
      actorUserId: currentUser.userId,
      action: 'attendance.integration_created',
      entityType: 'AttendanceIntegrationConfig',
      entityId: integration.id,
      afterSnapshot: {
        integrationType: integration.integrationType,
        isActive: integration.isActive,
        name: integration.name,
      },
    });

    return integration;
  }

  async updateIntegrationConfig(
    currentUser: AuthenticatedUser,
    integrationId: string,
    dto: UpdateAttendanceIntegrationDto,
  ) {
    const existing =
      await this.attendanceRepository.findAttendanceIntegrationById(
        currentUser.tenantId,
        integrationId,
      );

    if (!existing) {
      throw new NotFoundException('Attendance integration could not be found.');
    }

    await this.attendanceRepository.updateAttendanceIntegration(
      currentUser.tenantId,
      integrationId,
      {
        name: dto.name?.trim(),
        integrationType: dto.integrationType,
        description: normalizeOptionalText(dto.description),
        endpointUrl: normalizeOptionalText(dto.endpointUrl),
        username: normalizeOptionalText(dto.username),
        configJson: normalizeOptionalText(dto.configJson),
        updatedById: currentUser.userId,
      },
    );

    const updated =
      await this.attendanceRepository.findAttendanceIntegrationById(
        currentUser.tenantId,
        integrationId,
      );

    if (!updated) {
      throw new NotFoundException(
        'Attendance integration could not be reloaded.',
      );
    }

    await this.auditService.log({
      tenantId: currentUser.tenantId,
      actorUserId: currentUser.userId,
      action: 'attendance.integration_updated',
      entityType: 'AttendanceIntegrationConfig',
      entityId: updated.id,
      beforeSnapshot: {
        integrationType: existing.integrationType,
        name: existing.name,
      },
      afterSnapshot: {
        integrationType: updated.integrationType,
        name: updated.name,
      },
    });

    return updated;
  }

  async getPolicy(currentUser: AuthenticatedUser) {
    return this.resolvePolicy(currentUser.tenantId);
  }

  /**
   * Who was expected to attend on a date, and who was excused by the calendar.
   *
   * Owned by this module because the work calendar is an attendance concept:
   * before this existed, the dashboard derived absence from "no attendance row
   * today" alone and reported the entire workforce absent every weekend, on the
   * first screen a customer sees, while the check-in button on the same day
   * correctly said it was a scheduled off day (BUG-2008).
   *
   * `attendanceDate` is UTC midnight of the work date, matching how attendance
   * dates are stored everywhere else in this module.
   */
  async resolveAttendanceExpectation(
    tenantId: string,
    attendanceDate: Date,
    employeeWhere: Prisma.EmployeeWhereInput,
  ): Promise<{
    expectedEmployeeIds: string[];
    nonWorkingEmployeeIds: string[];
  }> {
    const resolutions =
      await this.attendanceRepository.resolveWorkDayForEmployees(
        tenantId,
        employeeWhere,
        attendanceDate,
        toWeekday(attendanceDate),
      );

    const expectedEmployeeIds: string[] = [];
    const nonWorkingEmployeeIds: string[] = [];

    for (const resolution of resolutions.values()) {
      if (resolution.isOffDay || resolution.holiday) {
        nonWorkingEmployeeIds.push(resolution.employeeId);
      } else {
        expectedEmployeeIds.push(resolution.employeeId);
      }
    }

    return { expectedEmployeeIds, nonWorkingEmployeeIds };
  }

  async getTodayAttendance(currentUser: AuthenticatedUser) {
    const employee = await this.getCurrentEmployee(currentUser);
    const context = await this.resolveSelfServiceContext(
      currentUser,
      employee.id,
      new Date(),
    );
    const entry =
      await this.attendanceRepository.findAttendanceEntryByEmployeeAndDate(
        currentUser.tenantId,
        employee.id,
        context.attendanceDate,
      );

    return entry ? this.mapAttendanceEntry(entry, currentUser) : null;
  }

  async getSelfServiceRuntimeContext(currentUser: AuthenticatedUser) {
    /*
     * An account with no employee record is a normal state, not a bad request.
     *
     * Administrator and support logins routinely have no employee of their own,
     * and the self-service action bar asks for this context on every
     * authenticated page. Throwing produced a 400 and a logged warning several
     * times per page load for those users, which buried real validation
     * failures in noise. The unavailable state is reported in the payload
     * instead, so the caller can hide the check-in controls and say why.
     */
    const employee = await this.employeesRepository.findByUserIdAndTenant(
      currentUser.tenantId,
      currentUser.userId,
    );

    if (!employee) {
      return this.buildUnavailableSelfServiceContext(
        'Attendance self-service is unavailable because no employee record is linked to your account.',
      );
    }
    const now = new Date();
    const context = await this.resolveSelfServiceContext(
      currentUser,
      employee.id,
      now,
    );
    const [
      openAttendance,
      attendanceForDate,
      policy,
      workSites,
      approvedLeave,
    ] = await Promise.all([
      this.attendanceRepository.findOpenAttendanceEntry(
        currentUser.tenantId,
        employee.id,
      ),
      this.attendanceRepository.findAttendanceEntryByEmployeeAndDate(
        currentUser.tenantId,
        employee.id,
        context.attendanceDate,
      ),
      this.resolvePolicy(currentUser.tenantId),
      this.attendanceRepository.listOfficeLocations(currentUser.tenantId),
      this.findApprovedLeave(
        currentUser.tenantId,
        employee.id,
        context.attendanceDate,
      ),
    ]);
    const completedBeforeCurrentShift =
      !openAttendance &&
      attendanceForDate &&
      isCompletedBeforeCurrentShiftWindow(attendanceForDate, context);
    const todayAttendance =
      openAttendance ??
      (completedBeforeCurrentShift ? null : attendanceForDate);
    const activeContext =
      openAttendance &&
      openAttendance.date.getTime() !== context.attendanceDate.getTime()
        ? await this.resolveSelfServiceContext(
            currentUser,
            employee.id,
            openAttendance.date,
          )
        : context;
    const resolvedShift = todayAttendance?.shiftTemplate ?? activeContext.shift;

    const state = !todayAttendance
      ? 'not-checked-in'
      : todayAttendance.checkOut
        ? 'completed'
        : todayAttendance.checkIn
          ? 'checked-in'
          : 'not-checked-in';
    const checkInBlocked =
      state !== 'checked-in' &&
      ((approvedLeave && !policy.allowCheckInOnApprovedLeave) ||
        Boolean(context.configurationError) ||
        (context.isOffDay && !policy.allowOffDayCheckIn) ||
        (Boolean(context.holiday) && !policy.allowHolidayCheckIn));
    const actionBlockedReason =
      state === 'checked-in'
        ? null
        : approvedLeave
          ? policy.allowCheckInOnApprovedLeave
            ? null
            : 'Check in is unavailable because you have approved leave today.'
          : context.configurationError
            ? context.configurationError
            : context.isOffDay && !policy.allowOffDayCheckIn
              ? `Check in is unavailable because ${formatBusinessDateKey(context.attendanceDate)} is a scheduled off day.`
              : context.holiday && !policy.allowHolidayCheckIn
                ? `Check in is unavailable because today is ${context.holiday.name}.`
                : state === 'completed'
                  ? 'You have already checked out for the current business date. A new check-in will be available on the next attendance date.'
                  : null;

    return {
      attendanceActionState: checkInBlocked ? 'blocked' : state,
      attendanceDate: formatBusinessDateKey(activeContext.attendanceDate),
      timezone: activeContext.timezone,
      allowedModes: policy.allowedModes.filter(isSelfServiceAttendanceMode),
      defaultAttendanceMode: resolveDefaultSelfServiceAttendanceMode(
        employee.workMode,
        policy.allowedModes,
      ),
      defaultOfficeLocationId:
        workSites.length === 1 ? (workSites[0]?.id ?? null) : null,
      resolvedShift: resolvedShift
        ? {
            id: resolvedShift.id,
            name: resolvedShift.name,
            code: resolvedShift.code,
            startTime: resolvedShift.startTime,
            endTime: resolvedShift.endTime,
            timezone: resolvedShift.timezone,
            breakMinutes: resolvedShift.breakMinutes,
            expectedHours: Number(resolvedShift.expectedHours),
            lateGraceMinutes: resolvedShift.lateGraceMinutes,
            earlyExitGraceMinutes: resolvedShift.earlyExitGraceMinutes,
            isNightShift: resolvedShift.isNightShift,
          }
        : null,
      workSites,
      todayAttendance: todayAttendance
        ? this.mapAttendanceEntry(todayAttendance, currentUser)
        : null,
      blockedReason: actionBlockedReason,
      /* Present on both paths so the client never has to infer it. */
      selfServiceAvailable: true,
      policy: {
        allowManualAdjustments: policy.allowManualAdjustments,
        officeRequiresWorkSite: policy.requireOfficeLocationForOfficeMode,
        remoteRequiresLocation: policy.requireRemoteLocationForRemoteMode,
        hybridRequiresLocation: policy.requireRemoteLocationForRemoteMode,
        locationCaptureRequired: policy.locationCaptureRequired,
        locationRequiredForModes: policy.locationRequiredForModes,
        allowIpFallback: policy.allowIpFallback,
        allowManualLocationException: policy.allowManualLocationException,
        locationTimeoutSeconds: policy.locationTimeoutSeconds,
        locationRetryAttempts: policy.locationRetryAttempts,
        highAccuracyLocation: policy.highAccuracyLocation,
        maxAllowedAccuracyMeters: policy.maxAllowedAccuracyMeters,
        captureLocationOnCheckIn: policy.captureLocationOnCheckIn,
        captureLocationOnCheckOut: policy.captureLocationOnCheckOut,
        storeIpAddress: policy.storeIpAddress,
        storeUserAgent: policy.storeUserAgent,
      },
      nonWorkingDayPolicy: {
        allowOffDayCheckIn: policy.allowOffDayCheckIn,
        allowHolidayCheckIn: policy.allowHolidayCheckIn,
        isOffDay: context.isOffDay,
        holiday: context.holiday,
      },
    };
  }

  async getRuntimeConfiguration(currentUser: AuthenticatedUser) {
    const [policy, persistedPolicy, persistedSettings] = await Promise.all([
      this.resolvePolicy(currentUser.tenantId),
      this.attendanceRepository.findAttendancePolicy(currentUser.tenantId),
      this.prisma.tenantSetting.findMany({
        where: {
          tenantId: currentUser.tenantId,
          category: 'attendance',
        },
        select: { key: true },
      }),
    ]);
    const issues: string[] = [];

    if (!persistedPolicy && persistedSettings.length === 0) {
      issues.push(
        'Attendance Configuration has not been saved. Catalog defaults are shown until Attendance Configuration is completed in Settings.',
      );
    }
    if (policy.allowedModes.length === 0) {
      issues.push(
        'Attendance allowed modes are missing or invalid. Review Attendance Configuration in Settings.',
      );
    }

    return {
      status:
        issues.length === 0 ? ('AVAILABLE' as const) : ('INVALID' as const),
      policy,
      issues,
      source: persistedPolicy
        ? ('policy' as const)
        : persistedSettings.length > 0
          ? ('settings' as const)
          : ('catalog-default' as const),
    };
  }

  async updatePolicy(
    currentUser: AuthenticatedUser,
    dto: UpdateAttendancePolicyDto,
  ) {
    const [existing, effective] = await Promise.all([
      this.attendanceRepository.findAttendancePolicy(currentUser.tenantId),
      this.resolvePolicy(currentUser.tenantId),
    ]);

    /*
     * CREATING THE ROW MUST NOT CHANGE BEHAVIOUR.
     *
     * The `AttendancePolicy` row is not seeded; it appears the first time
     * anyone saves this screen, and from that moment `resolvePolicy` reads its
     * columns instead of the attendance settings for every field it consults.
     * The create branch used to fill fields the caller omitted with hardcoded
     * constants, so a tenant that had configured a 10-minute grace in Settings
     * silently dropped to whatever the constant said (BUG-1980). Falling back
     * to the currently *effective* value instead means the row starts out
     * saying exactly what the tenant already had. That fallback originally
     * missed `lateCheckInGraceMinutes`, `lateCheckOutGraceMinutes` and
     * `requireOfficeLocationForOfficeMode` - the three fields fed by the
     * attendance settings category rather than by a policy-only constant -
     * so those three still fell to the column default of 0/0/true on first
     * save even after the rest of this fix landed; BUG-1980's follow-up
     * closes that gap.
     *
     * This does not settle the precedence question - the policy row still wins
     * over later settings edits, which is what EXECPLAN-0027 addresses - but it
     * stops the act of saving this screen from changing anything by itself.
     */
    const policy = await this.attendanceRepository.upsertAttendancePolicy(
      currentUser.tenantId,
      {
        tenantId: currentUser.tenantId,
        lateCheckInGraceMinutes:
          dto.lateCheckInGraceMinutes ?? effective.lateCheckInGraceMinutes,
        lateCheckOutGraceMinutes:
          dto.lateCheckOutGraceMinutes ?? effective.lateCheckOutGraceMinutes,
        requireOfficeLocationForOfficeMode:
          dto.requireOfficeLocationForOfficeMode ??
          effective.requireOfficeLocationForOfficeMode,
        allowManualAdjustments: dto.allowManualAdjustments,
        preventDuplicateAttendance: dto.preventDuplicateAttendance,
        allowCheckInOnApprovedLeave: dto.allowCheckInOnApprovedLeave,
        markMissingCheckout: dto.markMissingCheckout,
        allowOffDayCheckIn:
          dto.allowOffDayCheckIn ?? effective.allowOffDayCheckIn,
        allowHolidayCheckIn:
          dto.allowHolidayCheckIn ?? effective.allowHolidayCheckIn,
        allowHrAdminOverride:
          dto.allowHrAdminOverride ?? effective.allowHrAdminOverride,
        allowIpFallback: dto.allowIpFallback ?? effective.allowIpFallback,
        locationTimeoutSeconds:
          dto.locationTimeoutSeconds ?? effective.locationTimeoutSeconds,
        highAccuracyLocation:
          dto.highAccuracyLocation ?? effective.highAccuracyLocation,
        maxAllowedAccuracyMeters:
          dto.maxAllowedAccuracyMeters ?? effective.maxAllowedAccuracyMeters,
        storeIpAddress: dto.storeIpAddress ?? effective.storeIpAddress,
        storeUserAgent: dto.storeUserAgent ?? effective.storeUserAgent,
        ...MANDATORY_LOCATION_CAPTURE,
        createdById: currentUser.userId,
        updatedById: currentUser.userId,
      },
      {
        lateCheckInGraceMinutes: dto.lateCheckInGraceMinutes,
        lateCheckOutGraceMinutes: dto.lateCheckOutGraceMinutes,
        requireOfficeLocationForOfficeMode:
          dto.requireOfficeLocationForOfficeMode,
        allowManualAdjustments: dto.allowManualAdjustments,
        preventDuplicateAttendance: dto.preventDuplicateAttendance,
        allowCheckInOnApprovedLeave: dto.allowCheckInOnApprovedLeave,
        markMissingCheckout: dto.markMissingCheckout,
        allowOffDayCheckIn:
          dto.allowOffDayCheckIn ?? existing?.allowOffDayCheckIn ?? false,
        allowHolidayCheckIn:
          dto.allowHolidayCheckIn ?? existing?.allowHolidayCheckIn ?? false,
        allowHrAdminOverride:
          dto.allowHrAdminOverride ?? existing?.allowHrAdminOverride ?? true,
        allowIpFallback:
          dto.allowIpFallback ?? existing?.allowIpFallback ?? false,
        locationTimeoutSeconds:
          dto.locationTimeoutSeconds ?? existing?.locationTimeoutSeconds ?? 15,
        highAccuracyLocation:
          dto.highAccuracyLocation ?? existing?.highAccuracyLocation ?? true,
        maxAllowedAccuracyMeters:
          dto.maxAllowedAccuracyMeters ??
          existing?.maxAllowedAccuracyMeters ??
          null,
        storeIpAddress: dto.storeIpAddress ?? existing?.storeIpAddress ?? false,
        storeUserAgent: dto.storeUserAgent ?? existing?.storeUserAgent ?? false,
        /*
         * Written on every save so the stored row stops contradicting the
         * engine. These seven columns are the location mandate; the schema
         * defaults for six of them still say the opposite, which is what makes
         * anyone reading the schema to understand attendance behaviour wrong
         * (BUG-1981). Aligning the defaults themselves is a migration and is
         * deliberately not done here.
         */
        ...MANDATORY_LOCATION_CAPTURE,
        updatedById: currentUser.userId,
      },
    );

    await this.auditService.log({
      tenantId: currentUser.tenantId,
      actorUserId: currentUser.userId,
      action: 'attendance.policy_updated',
      entityType: 'AttendancePolicy',
      entityId: policy.id,
      beforeSnapshot: existing,
      afterSnapshot: policy,
    });

    return policy;
  }

  async listOfficeLocations(currentUser: AuthenticatedUser) {
    return this.attendanceRepository.listOfficeLocations(currentUser.tenantId);
  }

  async listShiftTemplates(currentUser: AuthenticatedUser) {
    return this.attendanceRepository.listShiftTemplates(currentUser.tenantId);
  }

  private async importRow(
    currentUser: AuthenticatedUser,
    batchId: string,
    row: ParsedCsvRow,
    employeeByCode: Map<string, { id: string; employeeCode: string }>,
    employeeByEmail: Map<string, { id: string; workEmail?: string | null }>,
    timezone: string,
  ) {
    const employee = resolveEmployeeFromImportRow(
      row,
      employeeByCode,
      employeeByEmail,
    );

    if (!employee) {
      throw new BadRequestException(
        'Employee could not be matched from employeeCode or workEmail.',
      );
    }

    const dateValue = row.values.date;
    if (!dateValue) {
      throw new BadRequestException('date is required.');
    }

    let attendanceDate: Date;
    try {
      attendanceDate = parseBusinessDateInput(dateValue);
    } catch {
      throw new BadRequestException('date must be a valid ISO date.');
    }

    this.assertAttendanceDateIsNotInFuture(attendanceDate, timezone);

    const existing =
      await this.attendanceRepository.findAttendanceEntryByEmployeeAndDate(
        currentUser.tenantId,
        employee.id,
        attendanceDate,
      );

    if (existing) {
      throw new ConflictException(
        'Attendance already exists for this employee and date.',
      );
    }

    const policy = await this.resolvePolicy(currentUser.tenantId);
    const officeLocationId = row.values.officeLocationId?.trim() || undefined;
    const attendanceMode = parseAttendanceMode(row.values.attendanceMode);
    const [workSchedule, officeLocation] = await Promise.all([
      this.attendanceRepository.findDefaultWorkSchedule(currentUser.tenantId),
      this.validateModeAndLocation(
        currentUser.tenantId,
        attendanceMode,
        policy,
        officeLocationId,
        parseNumber(row.values.remoteLatitude),
        parseNumber(row.values.remoteLongitude),
      ),
    ]);

    const checkIn = row.values.checkInTime
      ? combineDateAndTime(attendanceDate, row.values.checkInTime)
      : undefined;
    const checkOut = row.values.checkOutTime
      ? combineDateAndTime(attendanceDate, row.values.checkOutTime)
      : undefined;

    if (checkOut && !checkIn) {
      throw new BadRequestException(
        'checkInTime is required when checkOutTime is present.',
      );
    }

    if (checkIn && checkOut && checkOut < checkIn) {
      throw new BadRequestException(
        'checkOutTime cannot be earlier than checkInTime.',
      );
    }

    const lateCheckIn = checkIn
      ? resolveLateCheckIn(workSchedule, policy, checkIn)
      : { isLate: false, minutesLate: null };
    const lateCheckOut = checkOut
      ? resolveLateCheckOut(workSchedule, policy, checkOut)
      : { isLate: false, minutesLate: null };

    await this.attendanceRepository.createAttendanceEntry({
      tenantId: currentUser.tenantId,
      employeeId: employee.id,
      workScheduleId: workSchedule?.id,
      officeLocationId: officeLocation?.id,
      importedBatchId: batchId,
      date: attendanceDate,
      checkIn,
      checkOut,
      attendanceMode,
      status:
        parseAttendanceStatus(row.values.status) ??
        deriveManualStatus(
          checkIn,
          checkOut,
          lateCheckIn.isLate,
          attendanceMode,
        ),
      source: AttendanceEntrySource.IMPORT,
      checkInNote: normalizeOptionalText(row.values.checkInNote),
      checkOutNote: normalizeOptionalText(row.values.checkOutNote),
      workSummary: normalizeOptionalText(row.values.workSummary),
      notes: normalizeOptionalText(row.values.notes),
      remoteLatitude: parseNumber(row.values.remoteLatitude),
      remoteLongitude: parseNumber(row.values.remoteLongitude),
      remoteAddressText: normalizeOptionalText(row.values.remoteAddressText),
      isLateCheckIn: lateCheckIn.isLate,
      isLateCheckOut: lateCheckOut.isLate,
      lateCheckInMinutes: lateCheckIn.minutesLate,
      lateCheckOutMinutes: lateCheckOut.minutesLate,
      machineDeviceId: normalizeOptionalText(row.values.machineDeviceId),
      createdById: currentUser.userId,
      updatedById: currentUser.userId,
    });
  }

  /**
   * The same shape as a resolved context, with every action switched off.
   *
   * Mirroring the successful payload means the client renders its normal
   * disabled state and shows `blockedReason`, rather than needing a separate
   * branch for "this user has no employee record".
   */
  private buildUnavailableSelfServiceContext(reason: string) {
    return {
      attendanceActionState: 'blocked' as const,
      attendanceDate: formatBusinessDateKey(new Date()),
      timezone: 'UTC',
      allowedModes: [],
      defaultAttendanceMode: null,
      defaultOfficeLocationId: null,
      resolvedShift: null,
      workSites: [],
      todayAttendance: null,
      blockedReason: reason,
      selfServiceAvailable: false,
      policy: {
        allowManualAdjustments: false,
        officeRequiresWorkSite: false,
        remoteRequiresLocation: false,
        hybridRequiresLocation: false,
        locationCaptureRequired: false,
        locationRequiredForModes: [],
      },
    };
  }

  private async getCurrentEmployee(currentUser: AuthenticatedUser) {
    const employee = await this.employeesRepository.findByUserIdAndTenant(
      currentUser.tenantId,
      currentUser.userId,
    );

    if (!employee) {
      throw new BadRequestException(
        'No employee record is linked to the current user.',
      );
    }

    return employee;
  }

  /**
   * Reports why a manual entry for this employee and date would be refused.
   *
   * Import validation calls this so a dry run predicts the same shift and
   * work-schedule rules that `createManualEntry` enforces, instead of the user
   * discovering them one row at a time during the run.
   */
  async describeManualEntryBlockers(
    currentUser: AuthenticatedUser,
    employeeId: string,
    date: string,
  ): Promise<Array<{ field: string | null; message: string }>> {
    const employee = await this.prisma.employee.findFirst({
      where: {
        id: employeeId,
        tenantId: currentUser.tenantId,
        isDeleted: false,
      },
      select: { id: true },
    });

    if (!employee) {
      return [
        {
          field: 'employeeId',
          message: 'Selected employee does not belong to this tenant.',
        },
      ];
    }

    let context: Awaited<ReturnType<typeof this.resolveSelfServiceContext>>;

    try {
      context = await this.resolveSelfServiceContext(
        currentUser,
        employeeId,
        parseBusinessDateInput(date),
      );
    } catch (error) {
      return [
        {
          field: 'date',
          message:
            error instanceof Error
              ? error.message
              : 'The work schedule for this date could not be resolved.',
        },
      ];
    }

    if (!context.shift) {
      return [
        {
          field: 'date',
          message:
            'No active shift is configured for this employee on this date.',
        },
      ];
    }

    return [];
  }

  /**
   * Applies the server-side geofence and work-mode rules to a self-service punch.
   *
   * Returns null when no usable coordinates were supplied — the existing location
   * policy already decides whether that is acceptable, and duplicating that
   * judgement here would give two answers to one question.
   *
   * A refusal is thrown as a business error carrying a stable reason code, so the
   * UI can offer the right next step: "use the reader" is a different situation
   * from "ask your manager", and both are different from "request web attendance".
   */
  private async evaluateWebAttendance(
    currentUser: AuthenticatedUser,
    employeeId: string,
    dto: CheckInDto | CheckOutDto,
    now: Date,
    action: 'CHECK_IN' | 'CHECK_OUT',
    attendanceDate: Date,
  ): Promise<WebAttendanceDecision | null> {
    const latitude = firstFiniteNumber(
      dto.locationLatitude,
      dto.remoteLatitude,
    );
    const longitude = firstFiniteNumber(
      dto.locationLongitude,
      dto.remoteLongitude,
    );

    if (latitude === undefined || longitude === undefined) {
      return null;
    }

    const decision = await this.webAttendance.evaluate({
      tenantId: currentUser.tenantId,
      employeeId,
      position: {
        latitude,
        longitude,
        accuracyMeters:
          firstFiniteNumber(dto.locationAccuracyMeters, dto.locationAccuracy) ??
          null,
        capturedAt: now,
      },
      // The channel, not the arrangement. The decision returns the work mode.
      captureMethod: AttendanceMethod.WEB,
      at: now,
    });

    // Recorded whichever way the decision went, and BEFORE the refusal is
    // thrown. An employee who was told to use the reader otherwise leaves no
    // trace that they tried, which is exactly the evidence a disputed
    // attendance claim needs.
    await this.webAttendance.recordLocationEvidence({
      tenantId: currentUser.tenantId,
      employeeId,
      attendanceDate,
      action,
      captureSource: 'WEB',
      position: {
        latitude,
        longitude,
        accuracyMeters:
          firstFiniteNumber(dto.locationAccuracyMeters, dto.locationAccuracy) ??
          null,
        capturedAt: now,
      },
      decision,
      ipAddress: normalizeOptionalText(dto.ipAddress),
      userAgent: normalizeOptionalText(dto.userAgent),
    });

    if (decision.outcome === 'ALLOW') {
      return decision;
    }

    // 422 rather than 403: the request is well-formed and the employee is
    // permitted to record attendance — this particular way of recording it, from
    // this particular place, is what cannot be processed.
    throw new UnprocessableEntityException({
      code: decision.reasonCode,
      errorCode: decision.reasonCode,
      severity: 'WARNING',
      message: decision.message,
      // Lets the UI show "Request Web Attendance" only where a fallback path
      // genuinely exists, rather than offering it and having it refused.
      fallbackAvailable: decision.outcome === 'REQUIRE_FALLBACK_REQUEST',
      workSite: decision.workSiteName,
      distanceMeters: decision.evidence.distanceMeters,
      /*
       * The two numbers a poor-GPS refusal is actually about. Without them the
       * employee is told their location "could not be verified accurately
       * enough" and has no way to know whether they were close or nowhere near,
       * so the UI cannot say "1,240 m reported, 100 m required" and they cannot
       * judge whether moving to a window would help.
       */
      accuracyMeters: decision.evidence.accuracyMeters,
      requiredAccuracyMeters: decision.evidence.accuracyLimitMeters,
      geofenceRadiusMeters: decision.evidence.geofenceRadiusMeters,
    });
  }

  /**
   * Records an accepted self-service punch as raw evidence and queues
   * reconciliation.
   *
   * Web punches must flow through the same pipeline as device punches. Writing
   * only the AttendanceEntry would leave the engine with nothing to reconcile,
   * and a hybrid day cannot be built at all unless the device punches and the web
   * punches arrive in one ordered stream.
   *
   * Best effort by design: the attendance record is already committed, and
   * failing the employee's check-in because a queue write failed would punish
   * them for an internal problem. The gap is recoverable — the next punch or an
   * explicit reconciliation request rebuilds the day.
   */
  private async recordSelfServiceEvidence(
    currentUser: AuthenticatedUser,
    employeeId: string,
    direction: 'CHECK_IN' | 'CHECK_OUT',
    occurredAt: Date,
    decision: WebAttendanceDecision | null,
    context: { attendanceDate: Date; timezone: string },
  ): Promise<void> {
    if (!decision) return;

    try {
      await this.webAttendance.recordWebPunch({
        tenantId: currentUser.tenantId,
        employeeId,
        direction,
        occurredAt,
        decision,
        timezone: context.timezone,
        attendanceDate: context.attendanceDate,
        captureSource: 'WEB',
      });
    } catch (error) {
      AttendanceService.logger.error(
        `Self-service ${direction} evidence could not be recorded for employee ${employeeId}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }

  private async resolveSelfServiceContext(
    currentUser: AuthenticatedUser,
    employeeId: string,
    effectiveDate: Date,
  ) {
    const employee = await this.prisma.employee.findFirst({
      where: {
        tenantId: currentUser.tenantId,
        id: employeeId,
        isDeleted: false,
      },
      select: {
        id: true,
        businessUnitId: true,
        workMode: true,
      },
    });
    if (!employee) {
      throw new BadRequestException(
        'No employee record is linked to the current user.',
      );
    }

    const appContext =
      await this.configurationResolverService.resolveAppContext({
        tenantId: currentUser.tenantId,
        businessUnitId: employee.businessUnitId,
        employeeId,
        module: 'attendance',
        effectiveDate,
      });
    const calendarAttendanceDate = businessDateAtUtcMidnight(
      effectiveDate,
      appContext.timezone,
    );
    const previousAttendanceDate = addUtcDays(calendarAttendanceDate, -1);
    const previousWorkConfiguration =
      await this.attendanceRepository.resolveEmployeeWorkConfiguration(
        currentUser.tenantId,
        employeeId,
        previousAttendanceDate,
        toWeekday(previousAttendanceDate),
      );
    const previousScheduleDay = previousWorkConfiguration?.scheduleDay ?? null;
    const previousShift =
      previousScheduleDay?.isWorkingDay &&
      previousScheduleDay.shiftTemplate?.isActive &&
      previousScheduleDay.shiftTemplate.status === 'ACTIVE'
        ? previousScheduleDay.shiftTemplate
        : null;
    const usePreviousAttendanceDate = Boolean(
      previousShift &&
      isWithinOvernightShiftCarryover(
        effectiveDate,
        previousAttendanceDate,
        previousShift,
        appContext.timezone,
      ),
    );
    const attendanceDate = usePreviousAttendanceDate
      ? previousAttendanceDate
      : calendarAttendanceDate;
    const resolvedWorkConfiguration = usePreviousAttendanceDate
      ? previousWorkConfiguration
      : await this.attendanceRepository.resolveEmployeeWorkConfiguration(
          currentUser.tenantId,
          employeeId,
          attendanceDate,
          toWeekday(attendanceDate),
        );
    const workSchedule = resolvedWorkConfiguration?.workSchedule ?? null;
    const scheduleDay = resolvedWorkConfiguration?.scheduleDay ?? null;
    const shift =
      scheduleDay?.isWorkingDay &&
      scheduleDay.shiftTemplate?.isActive &&
      scheduleDay.shiftTemplate.status === 'ACTIVE'
        ? scheduleDay.shiftTemplate
        : null;
    const shiftWindow = shift
      ? resolveShiftWindow(attendanceDate, shift, appContext.timezone)
      : null;
    const holiday =
      resolvedWorkConfiguration?.holidayCalendarId &&
      resolvedWorkConfiguration.employee
        ? await this.attendanceRepository.findHolidayForEmployeeDate(
            currentUser.tenantId,
            resolvedWorkConfiguration.holidayCalendarId,
            attendanceDate,
            resolvedWorkConfiguration.employee.departmentId,
            resolvedWorkConfiguration.employee.locationId,
          )
        : null;
    const isWorkingDay = scheduleDay
      ? scheduleDay.isWorkingDay
      : Boolean(
          workSchedule?.weeklyWorkDays.includes(toWeekday(attendanceDate)),
        );
    const configurationError = !workSchedule
      ? 'No active work schedule is configured for this employee, department, work site, or tenant default.'
      : isWorkingDay && !shift
        ? `Work schedule "${workSchedule.name}" has no active shift configured for ${toWeekday(attendanceDate).toLowerCase()}.`
        : null;

    return {
      attendanceDate,
      timezone: appContext.timezone,
      workSchedule,
      shift,
      holiday,
      isOffDay: Boolean(workSchedule && !isWorkingDay),
      shiftStartAt: shiftWindow?.startAt ?? null,
      shiftEndAt: shiftWindow?.endAt ?? null,
      scheduleSource: resolvedWorkConfiguration?.source ?? null,
      configurationError,
    };
  }

  private findApprovedLeave(
    tenantId: string,
    employeeId: string,
    attendanceDate: Date,
  ) {
    return this.prisma.leaveRequest.findFirst({
      where: {
        tenantId,
        employeeId,
        status: LeaveRequestStatus.APPROVED,
        startDate: { lte: attendanceDate },
        endDate: { gte: attendanceDate },
      },
      select: { id: true },
    });
  }

  private canManageTenantAttendance(currentUser: AuthenticatedUser) {
    const roleKeys = currentUser.roleKeys ?? [];
    return (
      hasElevatedTenantRole(currentUser) ||
      roleKeys.includes(ROLE_KEYS.HR) ||
      roleKeys.includes('SUPER_ADMIN') ||
      currentUser.permissionKeys.includes('attendance.manage')
    );
  }

  private canReadAttendanceBeyondTeam(currentUser: AuthenticatedUser) {
    if (this.isManagerHierarchyScoped(currentUser)) {
      return false;
    }

    return (
      this.canManageTenantAttendance(currentUser) ||
      this.hasAttendanceAccessAtOrAbove(currentUser, SecurityPrivilege.READ, [
        SecurityAccessLevel.BUSINESS_UNIT,
        SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNITS,
        SecurityAccessLevel.ORGANIZATION,
        SecurityAccessLevel.TENANT,
      ])
    );
  }

  private canOverrideAttendance(currentUser: AuthenticatedUser) {
    return (
      this.canManageTenantAttendance(currentUser) ||
      currentUser.permissionKeys.includes('attendance.update') ||
      this.hasAttendanceAccessAtOrAbove(currentUser, SecurityPrivilege.WRITE, [
        SecurityAccessLevel.BUSINESS_UNIT,
        SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNITS,
        SecurityAccessLevel.ORGANIZATION,
        SecurityAccessLevel.TENANT,
      ]) ||
      this.hasAttendanceAccessAtOrAbove(currentUser, SecurityPrivilege.MANAGE, [
        SecurityAccessLevel.BUSINESS_UNIT,
        SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNITS,
        SecurityAccessLevel.ORGANIZATION,
        SecurityAccessLevel.TENANT,
      ])
    );
  }

  private hasAttendanceAccessAtOrAbove(
    currentUser: AuthenticatedUser,
    privilege: SecurityPrivilege,
    allowedLevels: SecurityAccessLevel[],
  ) {
    const minimumWeight = Math.min(
      ...allowedLevels.map((level) => SECURITY_ACCESS_LEVEL_WEIGHT[level] ?? 0),
    );

    return (
      currentUser.rolePrivileges?.some(
        (rolePrivilege) =>
          rolePrivilege.entityKey === 'attendance' &&
          rolePrivilege.privilege === privilege &&
          (SECURITY_ACCESS_LEVEL_WEIGHT[rolePrivilege.accessLevel] ?? 0) >=
            minimumWeight,
      ) ?? false
    );
  }

  private hasManagerRole(currentUser: AuthenticatedUser) {
    return currentUser.roleKeys?.includes(ROLE_KEYS.MANAGER) ?? false;
  }

  private isManagerHierarchyScoped(currentUser: AuthenticatedUser) {
    const roleKeys = currentUser.roleKeys ?? [];

    return (
      roleKeys.includes(ROLE_KEYS.MANAGER) &&
      !roleKeys.includes(ROLE_KEYS.CEO) &&
      !roleKeys.includes(ROLE_KEYS.HR) &&
      !hasElevatedTenantRole(currentUser)
    );
  }

  private async getAuthorizedAttendanceEntry(
    currentUser: AuthenticatedUser,
    entryId: string,
    requireOverrideAccess: boolean,
  ) {
    const entry = await this.attendanceRepository.findAttendanceEntryById(
      currentUser.tenantId,
      entryId,
    );

    if (!entry) {
      throw new NotFoundException('Attendance entry could not be found.');
    }

    const currentEmployee =
      await this.attendanceRepository.findEmployeeIdByUserId(
        currentUser.tenantId,
        currentUser.userId,
      );
    if (
      entry.employee.userId === currentUser.userId ||
      currentEmployee?.id === entry.employeeId
    ) {
      if (requireOverrideAccess && !this.canOverrideAttendance(currentUser)) {
        throw new ForbiddenException(
          'You do not have permission to override this attendance record.',
        );
      }

      return entry;
    }

    if (requireOverrideAccess) {
      if (!this.canOverrideAttendance(currentUser)) {
        throw new ForbiddenException(
          'You do not have permission to override this attendance record.',
        );
      }

      const employeeIds = await this.resolveAllTenantEmployeeIds(currentUser, {
        employeeId: entry.employeeId,
      });

      if (employeeIds.includes(entry.employeeId)) {
        return entry;
      }

      throw new ForbiddenException(
        'You do not have permission to override this attendance record.',
      );
    }

    if (this.canReadAttendanceBeyondTeam(currentUser)) {
      const employeeIds = await this.resolveAllTenantEmployeeIds(currentUser, {
        employeeId: entry.employeeId,
      });

      if (employeeIds.includes(entry.employeeId)) {
        return entry;
      }
    }

    if (this.hasManagerRole(currentUser)) {
      const employeeIds = await this.resolveReportingHierarchyEmployeeIds(
        currentUser,
        { employeeId: entry.employeeId },
      );

      if (employeeIds.includes(entry.employeeId)) {
        return entry;
      }
    }

    throw new ForbiddenException(
      'You do not have permission to view this attendance record.',
    );
  }

  private async resolvePolicy(tenantId: string) {
    const attendanceSettings =
      await this.tenantSettingsResolverService.getAttendanceSettings(tenantId);
    const policy =
      await this.attendanceRepository.findAttendancePolicy(tenantId);

    return {
      lateCheckInGraceMinutes:
        policy?.lateCheckInGraceMinutes ??
        attendanceSettings.defaultGraceMinutes,
      lateCheckOutGraceMinutes:
        policy?.lateCheckOutGraceMinutes ??
        attendanceSettings.defaultGraceMinutes,
      requireOfficeLocationForOfficeMode:
        policy?.requireOfficeLocationForOfficeMode ??
        attendanceSettings.enforceOfficeLocationForOfficeMode,
      ...MANDATORY_LOCATION_CAPTURE,
      allowIpFallback:
        policy?.allowIpFallback ?? attendanceSettings.allowIpFallback,
      locationTimeoutSeconds:
        policy?.locationTimeoutSeconds ??
        attendanceSettings.locationTimeoutSeconds,
      locationRetryAttempts: attendanceSettings.locationRetryAttempts,
      highAccuracyLocation:
        policy?.highAccuracyLocation ?? attendanceSettings.highAccuracyLocation,
      maxAllowedAccuracyMeters:
        policy?.maxAllowedAccuracyMeters ??
        attendanceSettings.maxAllowedAccuracyMeters,
      storeIpAddress:
        policy?.storeIpAddress ?? attendanceSettings.storeIpAddress,
      storeUserAgent:
        policy?.storeUserAgent ?? attendanceSettings.storeUserAgent,
      allowManualAdjustments: attendanceSettings.allowManualAdjustments,
      preventDuplicateAttendance: policy?.preventDuplicateAttendance ?? true,
      allowCheckInOnApprovedLeave: policy?.allowCheckInOnApprovedLeave ?? false,
      markMissingCheckout: policy?.markMissingCheckout ?? true,
      allowOffDayCheckIn: policy?.allowOffDayCheckIn ?? false,
      allowHolidayCheckIn: policy?.allowHolidayCheckIn ?? false,
      allowHrAdminOverride: policy?.allowHrAdminOverride ?? true,
      allowedModes: attendanceSettings.allowedModes,
      standardWorkHoursPerDay: attendanceSettings.standardWorkHoursPerDay,
    };
  }

  private async validateModeAndLocation(
    tenantId: string,
    attendanceMode: AttendanceMode,
    policy: AttendancePolicyShape,
    officeLocationId?: string,
    remoteLatitude?: number,
    remoteLongitude?: number,
    requireBrowserLocation = false,
  ) {
    if (!policy.allowedModes.includes(attendanceMode)) {
      throw new BadRequestException(
        `Attendance mode ${attendanceMode} is disabled for this tenant.`,
      );
    }

    if (attendanceMode === AttendanceMode.OFFICE) {
      if (!officeLocationId) {
        throw new BadRequestException(
          'Office location is required for office attendance.',
        );
      }

      const officeLocation =
        await this.attendanceRepository.findOfficeLocationById(
          tenantId,
          officeLocationId,
        );

      if (!officeLocation) {
        throw new BadRequestException(
          'Selected office location does not belong to this tenant.',
        );
      }

      return officeLocation;
    }

    if (
      requireBrowserLocation &&
      (attendanceMode === AttendanceMode.REMOTE ||
        attendanceMode === AttendanceMode.HYBRID) &&
      (remoteLatitude === undefined || remoteLongitude === undefined)
    ) {
      throw new BadRequestException(
        `${attendanceMode === AttendanceMode.HYBRID ? 'Hybrid' : 'Remote'} attendance requires browser location.`,
      );
    }

    return null;
  }

  private validateAttendanceLocationPayload(
    action: 'checkIn' | 'checkOut',
    attendanceMode: AttendanceMode,
    policy: AttendancePolicyShape,
    dto: CheckInDto | CheckOutDto,
    now: Date,
  ) {
    const latitude = firstFiniteNumber(
      dto.locationLatitude,
      dto.remoteLatitude,
    );
    const longitude = firstFiniteNumber(
      dto.locationLongitude,
      dto.remoteLongitude,
    );
    const accuracyMeters =
      firstFiniteNumber(dto.locationAccuracyMeters, dto.locationAccuracy) ??
      undefined;
    const source = normalizeOptionalText(dto.locationSource)?.toUpperCase();
    const confidence = normalizeOptionalText(
      dto.locationConfidence,
    )?.toUpperCase();
    const permissionState = normalizeOptionalText(dto.locationPermissionState);
    const failureReason = normalizeOptionalText(dto.locationFailureReason);
    const manualExceptionRequested =
      dto.manualLocationExceptionRequested === true;
    const policySnapshot = this.locationPolicySnapshot(policy, action);

    if (source === 'IP' && !policy.allowIpFallback) {
      throw new UnprocessableEntityException({
        code: 'LOCATION_CAPTURE_REQUIRED',
        errorCode: 'LOCATION_CAPTURE_REQUIRED',
        severity: 'WARNING',
        message: 'Approximate IP location is not allowed by tenant policy.',
      });
    }

    if (failureReason === 'PERMISSION_DENIED' && !manualExceptionRequested) {
      throw new ForbiddenException({
        code: 'LOCATION_PERMISSION_DENIED',
        errorCode: 'LOCATION_PERMISSION_DENIED',
        severity: 'WARNING',
        message:
          'Location permission is required for attendance. Please enable location access for this site from browser settings.',
      });
    }

    if (manualExceptionRequested) {
      throw new UnprocessableEntityException({
        code: 'LOCATION_CAPTURE_REQUIRED',
        errorCode: 'LOCATION_CAPTURE_REQUIRED',
        severity: 'WARNING',
        message:
          'Self-service attendance requires a current device location. Ask a manager to create a manual attendance record when location capture is impossible.',
      });
    }

    if (latitude === undefined || longitude === undefined) {
      throw new UnprocessableEntityException({
        code: 'LOCATION_CAPTURE_REQUIRED',
        errorCode: 'LOCATION_CAPTURE_REQUIRED',
        severity: 'WARNING',
        message:
          'Current location is required. Enable device and browser location access, then try again.',
      });
    }

    if (!source || !['GPS', 'WIFI', 'IP'].includes(source)) {
      throw new UnprocessableEntityException({
        code: 'LOCATION_CAPTURE_INVALID',
        errorCode: 'LOCATION_CAPTURE_INVALID',
        severity: 'WARNING',
        message: 'A verified device location source is required. Try again.',
      });
    }

    if (!dto.locationCapturedAt) {
      throw new UnprocessableEntityException({
        code: 'LOCATION_CAPTURE_INVALID',
        errorCode: 'LOCATION_CAPTURE_INVALID',
        severity: 'WARNING',
        message: 'A current location capture is required. Try again.',
      });
    }

    if (
      latitude !== undefined &&
      longitude !== undefined &&
      (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180)
    ) {
      throw new UnprocessableEntityException({
        code: 'LOCATION_CAPTURE_INVALID',
        errorCode: 'LOCATION_CAPTURE_INVALID',
        severity: 'WARNING',
        message: 'The captured location coordinates are invalid. Try again.',
      });
    }

    if (
      accuracyMeters !== undefined &&
      policy.maxAllowedAccuracyMeters !== null &&
      accuracyMeters > policy.maxAllowedAccuracyMeters &&
      !policy.allowIpFallback &&
      !policy.allowManualLocationException
    ) {
      throw new UnprocessableEntityException({
        code: 'LOCATION_CAPTURE_REQUIRED',
        errorCode: 'LOCATION_CAPTURE_REQUIRED',
        severity: 'WARNING',
        message: `Location accuracy must be within ${policy.maxAllowedAccuracyMeters} meters.`,
      });
    }

    return {
      latitude,
      longitude,
      accuracyMeters,
      source,
      confidence,
      permissionState,
      failureReason,
      ipAddress: policy.storeIpAddress
        ? normalizeOptionalText(dto.ipAddress)
        : undefined,
      userAgent: policy.storeUserAgent
        ? normalizeOptionalText(dto.userAgent)
        : undefined,
      manualLocationExceptionRequested: manualExceptionRequested,
      manualExceptionReason: normalizeOptionalText(
        dto.manualLocationExceptionReason,
      ),
      locationCapturedAt: dto.locationCapturedAt
        ? parseLocationCapturedAt(dto.locationCapturedAt, now)
        : undefined,
      policySnapshot,
    };
  }

  private locationPolicySnapshot(
    policy: AttendancePolicyShape,
    action: 'checkIn' | 'checkOut',
  ) {
    return {
      action,
      locationCaptureRequired: policy.locationCaptureRequired,
      locationRequiredForModes: policy.locationRequiredForModes,
      allowIpFallback: policy.allowIpFallback,
      allowManualLocationException: policy.allowManualLocationException,
      locationTimeoutSeconds: policy.locationTimeoutSeconds,
      locationRetryAttempts: policy.locationRetryAttempts,
      highAccuracyLocation: policy.highAccuracyLocation,
      maxAllowedAccuracyMeters: policy.maxAllowedAccuracyMeters,
      captureLocationOnCheckIn: policy.captureLocationOnCheckIn,
      captureLocationOnCheckOut: policy.captureLocationOnCheckOut,
      storeIpAddress: policy.storeIpAddress,
      storeUserAgent: policy.storeUserAgent,
    };
  }

  private async resolveAllTenantEmployeeIds(
    currentUser: AuthenticatedUser,
    query: Partial<AttendanceQueryDto>,
  ) {
    const tenantId = currentUser.tenantId;
    const accessibleBusinessUnitIds =
      currentUser.accessContext?.accessibleBusinessUnitIds ?? [];
    const attendanceReadAccessLevel = resolveEffectiveAccessLevel(
      currentUser,
      ENTITY_KEYS.ATTENDANCE,
      SecurityPrivilege.READ,
    );
    const canAccessAllBusinessUnits =
      hasElevatedTenantRole(currentUser) ||
      attendanceReadAccessLevel === SecurityAccessLevel.TENANT ||
      currentUser.accessContext?.canAccessAllBusinessUnits === true;
    const accessWhere: Prisma.EmployeeWhereInput = canAccessAllBusinessUnits
      ? {}
      : accessibleBusinessUnitIds.length > 0
        ? {
            OR: [
              { businessUnitId: { in: accessibleBusinessUnitIds } },
              { user: { businessUnitId: { in: accessibleBusinessUnitIds } } },
            ],
          }
        : { id: '__attendance_no_business_unit_access__' };

    if (query.employeeId) {
      const employee =
        await this.employeesRepository.findHierarchyNodeByIdAndTenant(
          tenantId,
          query.employeeId,
        );

      if (!employee) {
        throw new BadRequestException(
          'Selected employee does not belong to this tenant.',
        );
      }

      if (
        !canAccessAllBusinessUnits &&
        !accessibleBusinessUnitIds.includes(employee.businessUnitId ?? '') &&
        !accessibleBusinessUnitIds.includes(employee.user?.businessUnitId ?? '')
      ) {
        throw new ForbiddenException(
          'You do not have permission to view attendance for this employee.',
        );
      }

      return [employee.id];
    }

    const employees = await this.employeesRepository.findByTenant(
      tenantId,
      {
        page: 1,
        pageSize: 1000,
        search: undefined,
        employmentStatus: undefined,
        reportingManagerEmployeeId: undefined,
      },
      accessWhere,
    );

    let items = employees.items;

    if (query.departmentId) {
      items = items.filter(
        (employee) => employee.departmentId === query.departmentId,
      );
    }

    return items.map((employee) => employee.id);
  }

  private async resolveDirectReportEmployeeIds(
    currentUser: AuthenticatedUser,
    query: Partial<AttendanceQueryDto>,
  ) {
    const currentEmployee = await this.getCurrentEmployee(currentUser);
    const directReports = await this.employeesRepository.findDirectReports(
      currentUser.tenantId,
      currentEmployee.id,
    );

    const filteredReports = query.departmentId
      ? directReports.filter(
          (employee) => employee.department?.id === query.departmentId,
        )
      : directReports;
    const directReportIds = filteredReports.map((employee) => employee.id);

    if (query.employeeId) {
      if (!directReportIds.includes(query.employeeId)) {
        throw new ForbiddenException(
          'You can only view attendance for your direct reports.',
        );
      }

      return [query.employeeId];
    }

    return directReportIds;
  }

  private async resolveReportingHierarchyEmployeeIds(
    currentUser: AuthenticatedUser,
    query: Partial<AttendanceQueryDto>,
  ) {
    const currentEmployee = await this.getCurrentEmployee(currentUser);
    const hierarchyIds = new Set<string>();
    let frontier = [currentEmployee.id];

    while (frontier.length > 0) {
      const nextFrontier: string[] = [];

      for (const managerEmployeeId of frontier) {
        const directReports = await this.employeesRepository.findDirectReports(
          currentUser.tenantId,
          managerEmployeeId,
        );

        for (const employee of directReports) {
          if (
            query.departmentId &&
            employee.department?.id !== query.departmentId
          ) {
            continue;
          }

          if (!hierarchyIds.has(employee.id)) {
            hierarchyIds.add(employee.id);
            nextFrontier.push(employee.id);
          }
        }
      }

      frontier = nextFrontier;
    }

    if (query.employeeId) {
      if (!hierarchyIds.has(query.employeeId)) {
        throw new ForbiddenException(
          'You can only view attendance for employees in your reporting hierarchy.',
        );
      }

      return [query.employeeId];
    }

    if (hierarchyIds.size === 0 && !this.hasManagerRole(currentUser)) {
      throw new ForbiddenException(
        'You do not have permission to view team attendance.',
      );
    }

    return Array.from(hierarchyIds);
  }

  private mapAttendanceList(
    items: AttendanceEntryWithRelations[],
    total: number,
    query: AttendanceQueryDto,
    filters: {
      scope: 'mine' | 'team' | 'tenant';
      employeeId: string | null;
      summaryItems?: AttendanceEntryWithRelations[];
      summaryView?: 'day' | 'week' | 'month';
      summaryAnchorDate?: string;
    },
  ) {
    const summary = buildSummaryResponse(
      filters.summaryItems ?? items,
      filters.summaryView ?? query.view ?? 'week',
      filters.summaryAnchorDate ?? query.dateFrom ?? currentDateKey(),
      { scope: filters.scope },
    );
    const mappedItems = items.map((item) => this.mapAttendanceEntry(item));

    return {
      items: mappedItems,
      data: mappedItems,
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalItems: total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
      summary: summary.totals,
      filters: {
        search: query.search ?? null,
        dateFrom: query.dateFrom ?? null,
        dateTo: query.dateTo ?? null,
        status: query.status ?? null,
        attendanceMode: query.attendanceMode ?? null,
        source: query.source ?? null,
        employeeId: filters.employeeId,
        departmentId: query.departmentId ?? null,
        officeLocationId: query.officeLocationId ?? null,
        sortField: query.sortField ?? 'date',
        sortDirection: query.sortDirection ?? 'desc',
        scope: filters.scope,
      },
    };
  }

  private mapAttendanceEntry(
    entry: AttendanceEntryWithRelations,
    currentUser?: AuthenticatedUser,
  ) {
    const isCurrentUsersEntry =
      currentUser !== undefined && entry.employee.userId === currentUser.userId;
    const canCurrentUserCheckOut =
      isCurrentUsersEntry && entry.checkIn !== null && entry.checkOut === null;
    const durationMinutes =
      entry.checkIn && entry.checkOut
        ? Math.max(0, differenceInMinutes(entry.checkOut, entry.checkIn))
        : null;
    const durationLabel =
      durationMinutes === null ? null : formatDurationMinutes(durationMinutes);
    const resolvedWorkSite = entry.officeLocation ?? entry.employee.location;
    const officeLocationText = formatOfficeLocation(resolvedWorkSite);
    const checkInAddressText =
      entry.checkInAddressText ??
      (entry.attendanceMode === AttendanceMode.OFFICE
        ? officeLocationText
        : entry.remoteAddressText);
    const checkOutAddressText =
      entry.checkOutAddressText ??
      (entry.attendanceMode === AttendanceMode.OFFICE
        ? officeLocationText
        : entry.remoteAddressText);
    const checkInLocationText =
      checkInAddressText ??
      formatCoordinatePair(entry.checkInLatitude, entry.checkInLongitude);
    const checkOutLocationText =
      checkOutAddressText ??
      formatCoordinatePair(entry.checkOutLatitude, entry.checkOutLongitude);

    return {
      id: entry.id,
      tenantId: entry.tenantId,
      employeeId: entry.employeeId,
      workScheduleId: entry.workScheduleId,
      shiftTemplateId: entry.shiftTemplateId,
      officeLocationId: entry.officeLocationId,
      workSite: resolvedWorkSite,
      importedBatchId: entry.importedBatchId,
      attendanceDate: entry.date,
      date: entry.date,
      checkInAt: entry.checkIn,
      checkOutAt: entry.checkOut,
      checkIn: entry.checkIn,
      checkOut: entry.checkOut,
      attendanceMode: entry.attendanceMode,
      status: entry.status,
      source: entry.source,
      checkInSource: entry.checkInSource,
      checkOutSource: entry.checkOutSource,
      checkInNote: entry.checkInNote,
      checkOutNote: entry.checkOutNote,
      workSummary: entry.workSummary,
      notes: entry.notes,
      remoteLatitude: entry.remoteLatitude,
      remoteLongitude: entry.remoteLongitude,
      remoteAddressText: entry.remoteAddressText,
      checkInAddressText,
      checkOutAddressText,
      location:
        resolvedWorkSite ??
        entry.remoteAddressText ??
        formatCoordinatePair(entry.remoteLatitude, entry.remoteLongitude),
      checkInLatitude: entry.checkInLatitude,
      checkInLongitude: entry.checkInLongitude,
      checkInLocation: checkInLocationText,
      checkInLocationAccuracy: entry.checkInLocationAccuracy,
      checkInLocationCapturedAt: entry.checkInLocationCapturedAt,
      checkOutLatitude: entry.checkOutLatitude,
      checkOutLongitude: entry.checkOutLongitude,
      checkOutLocation: entry.checkOut ? checkOutLocationText : null,
      checkOutLocationAccuracy: entry.checkOutLocationAccuracy,
      checkOutLocationCapturedAt: entry.checkOutLocationCapturedAt,
      locationLatitude: entry.locationLatitude,
      locationLongitude: entry.locationLongitude,
      locationAccuracyMeters: entry.locationAccuracyMeters,
      locationSource: entry.locationSource,
      locationConfidence: entry.locationConfidence,
      locationCapturedAt: entry.locationCapturedAt,
      locationPermissionState: entry.locationPermissionState,
      locationFailureReason: entry.locationFailureReason,
      ipAddress: entry.ipAddress,
      userAgent: entry.userAgent,
      manualLocationExceptionRequested: entry.manualLocationExceptionRequested,
      manualLocationExceptionReason: entry.manualLocationExceptionReason,
      locationPolicySnapshot: entry.locationPolicySnapshot,
      isLateCheckIn: entry.isLateCheckIn,
      isLateCheckOut: entry.isLateCheckOut,
      lateCheckInMinutes: entry.lateCheckInMinutes,
      lateCheckOutMinutes: entry.lateCheckOutMinutes,
      machineDeviceId: entry.machineDeviceId,
      durationMinutes,
      durationLabel,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
      employee: {
        id: entry.employee.id,
        employeeCode: entry.employee.employeeCode,
        firstName: entry.employee.firstName,
        lastName: entry.employee.lastName,
        preferredName: entry.employee.preferredName,
        fullName: `${entry.employee.firstName} ${entry.employee.lastName}`,
        managerEmployeeId: entry.employee.managerEmployeeId,
        department: entry.employee.department,
        designation: entry.employee.designation,
        manager: entry.employee.manager
          ? {
              id: entry.employee.manager.id,
              employeeCode: entry.employee.manager.employeeCode,
              firstName: entry.employee.manager.firstName,
              lastName: entry.employee.manager.lastName,
              preferredName: entry.employee.manager.preferredName,
            }
          : null,
      },
      officeLocation: entry.officeLocation,
      workSchedule: entry.workSchedule,
      shift: entry.shiftTemplate,
      importedBatch: entry.importedBatch,
      canCurrentUserEdit: currentUser
        ? this.canManageTenantAttendance(currentUser)
        : false,
      canCurrentUserCheckOut,
      checkOutBlockedReason: canCurrentUserCheckOut
        ? null
        : resolveCheckOutBlockedReason(
            currentUser,
            isCurrentUsersEntry,
            entry.checkIn,
            entry.checkOut,
          ),
      isCurrentUsersEntry,
    };
  }
}

function resolveCheckOutBlockedReason(
  currentUser: AuthenticatedUser | undefined,
  isCurrentUsersEntry: boolean,
  checkIn: Date | null,
  checkOut: Date | null,
) {
  if (!currentUser) {
    return null;
  }

  if (checkIn === null) {
    return 'You cannot check out before checking in.';
  }

  if (checkOut !== null) {
    return 'This attendance session has already been checked out.';
  }

  if (!isCurrentUsersEntry) {
    return 'This attendance entry is not linked to your current user session.';
  }

  return 'Checkout is unavailable for this attendance entry.';
}

function toStartOfDay(date: Date) {
  const normalized = new Date(date);
  normalized.setHours(0, 0, 0, 0);
  return normalized;
}

function combineDateAndTime(date: Date, time: string) {
  const [hours, minutes] = time.split(':').map(Number);
  const combined = new Date(date);
  combined.setHours(hours, minutes, 0, 0);
  return combined;
}

function parseBusinessDateInput(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new BadRequestException('date must be a valid ISO date.');
  }
  const parsed = new Date(`${value}T12:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestException('date must be a valid ISO date.');
  }
  return parsed;
}

function isCompletedBeforeCurrentShiftWindow(
  entry: Pick<
    AttendanceEntryWithRelations,
    'checkIn' | 'checkOut' | 'shiftTemplate'
  >,
  context: {
    shift?: { isNightShift: boolean } | null;
    shiftStartAt?: Date | null;
  },
) {
  if (
    !entry.checkIn ||
    !entry.checkOut ||
    !context.shift?.isNightShift ||
    !context.shiftStartAt
  ) {
    return false;
  }

  return (
    entry.checkIn < context.shiftStartAt &&
    entry.checkOut < context.shiftStartAt
  );
}

function resolveLateCheckIn(
  schedule: {
    weeklyWorkDays: WorkWeekday[];
    standardStartTime: string;
  } | null,
  policy: AttendancePolicyShape,
  currentDateTime: Date,
  shift?: { startTime: string; lateGraceMinutes: number } | null,
) {
  if (!schedule) {
    return { isLate: false, minutesLate: null as number | null };
  }

  const weekday = toWeekday(currentDateTime);

  if (!schedule.weeklyWorkDays.includes(weekday)) {
    return { isLate: false, minutesLate: null as number | null };
  }

  const startAt = combineDateAndTime(
    toStartOfDay(currentDateTime),
    shift?.startTime ?? schedule.standardStartTime,
  );
  startAt.setMinutes(
    startAt.getMinutes() +
      (shift?.lateGraceMinutes ?? policy.lateCheckInGraceMinutes),
  );
  const minutesLate = differenceInMinutes(currentDateTime, startAt);

  return {
    isLate: currentDateTime > startAt,
    minutesLate: currentDateTime > startAt ? minutesLate : null,
  };
}

function resolveLateCheckOut(
  schedule: {
    weeklyWorkDays: WorkWeekday[];
    standardEndTime: string;
  } | null,
  policy: AttendancePolicyShape,
  currentDateTime: Date,
  shift?: { endTime: string; earlyExitGraceMinutes: number } | null,
) {
  if (!schedule) {
    return { isLate: false, minutesLate: null as number | null };
  }

  const weekday = toWeekday(currentDateTime);

  if (!schedule.weeklyWorkDays.includes(weekday)) {
    return { isLate: false, minutesLate: null as number | null };
  }

  const endAt = combineDateAndTime(
    toStartOfDay(currentDateTime),
    shift?.endTime ?? schedule.standardEndTime,
  );
  endAt.setMinutes(
    endAt.getMinutes() -
      (shift?.earlyExitGraceMinutes ?? policy.lateCheckOutGraceMinutes),
  );
  return {
    isLate: currentDateTime < endAt,
    minutesLate:
      currentDateTime < endAt
        ? differenceInMinutes(endAt, currentDateTime)
        : null,
  };
}

/**
 * Translates the engine's work mode onto the legacy AttendanceMode column.
 *
 * FIELD folds to OFFICE because AttendanceMode has no field value and a field
 * visit is on-site presence for this column's purposes. The precise mode is not
 * lost: AttendanceDay and each session keep the real EmployeeWorkMode.
 */
function toAttendanceMode(workMode: EmployeeWorkMode): AttendanceMode {
  switch (workMode) {
    case EmployeeWorkMode.REMOTE:
      return AttendanceMode.REMOTE;
    case EmployeeWorkMode.HYBRID:
      return AttendanceMode.HYBRID;
    case EmployeeWorkMode.FIELD:
    case EmployeeWorkMode.OFFICE:
    default:
      return AttendanceMode.OFFICE;
  }
}

/** Two decimal places, matching how attendance hours are reported elsewhere. */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function mergeNotes(existing: string | null | undefined, incoming?: string) {
  const next = incoming?.trim();

  if (!next) {
    return existing ?? null;
  }

  if (!existing?.trim()) {
    return next;
  }

  return `${existing}\n${next}`;
}

function normalizeOptionalText(value: string | null | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function firstFiniteNumber(...values: Array<number | undefined | null>) {
  return values.find(
    (value): value is number =>
      typeof value === 'number' && Number.isFinite(value),
  );
}

/**
 * Maps an approved correction's requested work mode onto the entry's
 * `AttendanceMode` column, or refuses the approval outright.
 *
 * BUG-2504. `EmployeeWorkMode` (the request's type) and `AttendanceMode` (the
 * entry's) are not the same enum: OFFICE, REMOTE and HYBRID name the same
 * thing in both and map directly, but `EmployeeWorkMode.FIELD` has no
 * `AttendanceMode` counterpart at all. Widening `AttendanceMode` to add one is
 * a schema decision with its own migration and its own consumers (reporting,
 * payroll inputs, the attendance list filter) — not something to decide inside
 * this bug fix. Writing FIELD onto `derivedWorkMode` instead was considered and
 * rejected: that column is owned by the reconciliation engine, and an approval
 * writing it too would put two writers on one field.
 *
 * `null` means "the correction did not request a mode change" — the caller
 * keeps whatever the entry already had. A thrown `UnprocessableEntityException`
 * means "this correction asked for something the record cannot yet represent",
 * which the acceptance criteria require to be a refusal, never a silent no-op.
 */
function resolveApprovedAttendanceMode(
  requestedWorkMode: EmployeeWorkMode | null,
): AttendanceMode | null {
  switch (requestedWorkMode) {
    case null:
    case undefined:
      return null;
    case EmployeeWorkMode.OFFICE:
      return AttendanceMode.OFFICE;
    case EmployeeWorkMode.REMOTE:
      return AttendanceMode.REMOTE;
    case EmployeeWorkMode.HYBRID:
      // Rejected at request creation (createCorrectionRequest) because HYBRID
      // describes a whole day, not one correction. Handled here too, as a
      // second line of defense rather than trusted to have been caught
      // upstream of every possible caller.
      return AttendanceMode.HYBRID;
    case EmployeeWorkMode.FIELD:
      throw new UnprocessableEntityException({
        code: 'ATTENDANCE_MODE_NOT_SUPPORTED',
        errorCode: 'ATTENDANCE_MODE_NOT_SUPPORTED',
        severity: 'WARNING',
        message:
          'Field work has no attendance-mode equivalent on the record yet. Approve the site and time changes on their own, or raise a request to widen attendance mode support before approving this one.',
      });
    default:
      return null;
  }
}

function deriveManualStatus(
  checkIn: Date | undefined,
  checkOut: Date | undefined,
  isLateCheckIn: boolean,
  attendanceMode: AttendanceMode,
) {
  if (!checkIn) {
    return AttendanceEntryStatus.ABSENT;
  }

  if (checkIn && !checkOut) {
    return AttendanceEntryStatus.MISSED_CHECK_OUT;
  }

  if (attendanceMode === AttendanceMode.REMOTE || isLateCheckIn) {
    return AttendanceEntryStatus.LATE;
  }

  return AttendanceEntryStatus.PRESENT;
}

function resolveAttendanceExceptionType(entry: AttendanceEntryWithRelations) {
  if (entry.status === AttendanceEntryStatus.ABSENT) {
    return 'absence_without_leave' as const;
  }
  if (entry.status === AttendanceEntryStatus.MISSED_CHECK_OUT) {
    return 'missing_checkout' as const;
  }
  if (entry.status === AttendanceEntryStatus.LATE || entry.isLateCheckIn) {
    return 'late_check_in' as const;
  }
  return null;
}

function formatAttendanceRecordNumber(entry: AttendanceEntryWithRelations) {
  return `${entry.employee.employeeCode}-${entry.date.toISOString().slice(0, 10)}`;
}

function formatEmployeeName(employee: {
  firstName: string;
  lastName: string;
  preferredName?: string | null;
}) {
  return [
    employee.preferredName || employee.firstName,
    employee.preferredName ? null : employee.lastName,
  ]
    .filter(Boolean)
    .join(' ');
}

function summaryQueryToAttendanceQuery(
  query: AttendanceSummaryQueryDto,
): AttendanceQueryDto {
  const anchor = query.date ? new Date(query.date) : new Date();
  const { dateFrom, dateTo } = resolveSummaryRange(anchor, query.view);

  return {
    dateFrom: dateFrom.toISOString().slice(0, 10),
    dateTo: dateTo.toISOString().slice(0, 10),
    page: 1,
    pageSize: 500,
    view: query.view,
  };
}

function resolveSummaryRange(anchor: Date, view: 'day' | 'week' | 'month') {
  const start = toStartOfDay(anchor);
  const end = toStartOfDay(anchor);

  if (view === 'day') {
    return { dateFrom: start, dateTo: end };
  }

  if (view === 'week') {
    const day = start.getDay();
    const diffToMonday = day === 0 ? -6 : 1 - day;
    start.setDate(start.getDate() + diffToMonday);
    end.setTime(start.getTime());
    end.setDate(start.getDate() + 6);
    return { dateFrom: start, dateTo: end };
  }

  start.setDate(1);
  end.setMonth(start.getMonth() + 1, 0);
  return { dateFrom: start, dateTo: end };
}

function buildSummaryResponse(
  items: AttendanceEntryWithRelations[],
  view: 'day' | 'week' | 'month',
  anchorDate: string,
  options: { scope: 'mine' | 'team' | 'tenant' },
) {
  const buckets = new Map<
    string,
    {
      key: string;
      label: string;
      attendanceDate: string;
      entryCount: number;
      presentCount: number;
      lateCount: number;
      remoteCount: number;
      officeCount: number;
      missedCheckoutCount: number;
      workedMinutes: number;
    }
  >();

  for (const item of items) {
    const attendanceDate = item.date.toISOString().slice(0, 10);
    const key = bucketKey(item.date, view);
    const existing = buckets.get(key) ?? {
      key,
      label: bucketLabel(item.date, view),
      attendanceDate,
      entryCount: 0,
      presentCount: 0,
      lateCount: 0,
      remoteCount: 0,
      officeCount: 0,
      missedCheckoutCount: 0,
      workedMinutes: 0,
    };

    existing.entryCount += 1;
    if (item.status === AttendanceEntryStatus.PRESENT) {
      existing.presentCount += 1;
    }
    if (item.status === AttendanceEntryStatus.LATE || item.isLateCheckIn) {
      existing.lateCount += 1;
    }
    if (item.attendanceMode === AttendanceMode.REMOTE) {
      existing.remoteCount += 1;
    }
    if (item.attendanceMode === AttendanceMode.OFFICE) {
      existing.officeCount += 1;
    }
    if (item.status === AttendanceEntryStatus.MISSED_CHECK_OUT) {
      existing.missedCheckoutCount += 1;
    }
    if (item.checkIn && item.checkOut) {
      existing.workedMinutes += differenceInMinutes(
        item.checkOut,
        item.checkIn,
      );
    }

    buckets.set(key, existing);
  }

  const bucketItems = Array.from(buckets.values()).map((bucket) => ({
    ...bucket,
    workedLabel: formatDurationMinutes(bucket.workedMinutes),
  }));
  const totalWorkedMinutes = items.reduce((total, item) => {
    if (!item.checkIn || !item.checkOut) {
      return total;
    }
    return total + differenceInMinutes(item.checkOut, item.checkIn);
  }, 0);

  return {
    scope: options.scope,
    view,
    anchorDate,
    totals: {
      entries: items.length,
      present: items.filter(
        (item) => item.status === AttendanceEntryStatus.PRESENT,
      ).length,
      late: items.filter(
        (item) =>
          item.status === AttendanceEntryStatus.LATE || item.isLateCheckIn,
      ).length,
      remote: items.filter(
        (item) => item.attendanceMode === AttendanceMode.REMOTE,
      ).length,
      office: items.filter(
        (item) => item.attendanceMode === AttendanceMode.OFFICE,
      ).length,
      missedCheckout: items.filter(
        (item) => item.status === AttendanceEntryStatus.MISSED_CHECK_OUT,
      ).length,
      workedMinutes: totalWorkedMinutes,
      workedLabel: formatDurationMinutes(totalWorkedMinutes),
    },
    buckets: bucketItems,
  };
}

function bucketKey(date: Date, view: 'day' | 'week' | 'month') {
  const normalized = toStartOfDay(date);
  if (view === 'day') {
    return normalized.toISOString().slice(0, 10);
  }
  if (view === 'week') {
    const day = normalized.getDay();
    const diffToMonday = day === 0 ? -6 : 1 - day;
    normalized.setDate(normalized.getDate() + diffToMonday);
    return normalized.toISOString().slice(0, 10);
  }
  return `${normalized.getFullYear()}-${String(normalized.getMonth() + 1).padStart(2, '0')}`;
}

function bucketLabel(date: Date, view: 'day' | 'week' | 'month') {
  if (view === 'day') {
    return date.toLocaleDateString();
  }
  if (view === 'week') {
    const start = new Date(date);
    const day = start.getDay();
    const diffToMonday = day === 0 ? -6 : 1 - day;
    start.setDate(start.getDate() + diffToMonday);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    return `${start.toLocaleDateString()} - ${end.toLocaleDateString()}`;
  }
  return date.toLocaleDateString([], { month: 'long', year: 'numeric' });
}

function buildExportFileName(query: AttendanceQueryDto) {
  const from = query.dateFrom ?? currentDateKey();
  const to = query.dateTo ?? currentDateKey();
  return `attendance-${from}-to-${to}.csv`;
}

function buildAttendanceCsv(items: Array<Record<string, unknown>>) {
  const header = [
    'Employee',
    'Employee Code',
    'Date',
    'Check In',
    'Check Out',
    'Duration Minutes',
    'Mode',
    'Status',
    'Source',
    'Office Location',
    'Remote Address',
  ];

  const lines = [header.join(',')];

  for (const item of items) {
    const employee = item.employee as {
      fullName: string;
      employeeCode: string;
    };
    lines.push(
      [
        escapeCsv(employee.fullName),
        escapeCsv(employee.employeeCode),
        escapeCsv(scalarToString(item.attendanceDate).slice(0, 10)),
        escapeCsv(
          item.checkInAt
            ? new Date(scalarToString(item.checkInAt)).toISOString()
            : '',
        ),
        escapeCsv(
          item.checkOutAt
            ? new Date(scalarToString(item.checkOutAt)).toISOString()
            : '',
        ),
        escapeCsv(scalarToString(item.durationLabel)),
        escapeCsv(scalarToString(item.attendanceMode)),
        escapeCsv(scalarToString(item.status)),
        escapeCsv(scalarToString(item.source)),
        escapeCsv(
          scalarToString(
            (item.officeLocation as { name?: string } | null)?.name,
          ),
        ),
        escapeCsv(scalarToString(item.remoteAddressText)),
      ].join(','),
    );
  }

  return lines.join('\n');
}

function scalarToString(value: unknown) {
  if (value instanceof Date) {
    return value.toISOString();
  }

  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return String(value);
  }

  return '';
}

function escapeCsv(value: string) {
  const escaped = value.replace(/"/g, '""');
  return `"${escaped}"`;
}

function formatDurationMinutes(value: number) {
  const hours = Math.floor(value / 60);
  const minutes = value % 60;
  if (hours === 0) {
    return `${minutes} ${minutes === 1 ? 'min' : 'mins'}`;
  }

  if (minutes === 0) {
    return `${hours} ${hours === 1 ? 'hr' : 'hrs'}`;
  }

  return `${hours} ${hours === 1 ? 'hr' : 'hrs'} ${minutes} ${
    minutes === 1 ? 'min' : 'mins'
  }`;
}

function formatCoordinatePair(
  latitude: number | null | undefined,
  longitude: number | null | undefined,
) {
  if (
    latitude === null ||
    latitude === undefined ||
    longitude === null ||
    longitude === undefined
  ) {
    return null;
  }

  return `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
}

function formatOfficeLocation(
  location:
    | AttendanceEntryWithRelations['officeLocation']
    | AttendanceEntryWithRelations['employee']['location'],
) {
  if (!location) return null;
  return [location.name, location.city, location.state, location.country]
    .filter(Boolean)
    .join(', ');
}

function parseLocationCapturedAt(value: string | undefined, fallback: Date) {
  if (!value) return fallback;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestException(
      'Location captured timestamp must be a valid ISO timestamp.',
    );
  }
  const ageMilliseconds = fallback.getTime() - parsed.getTime();
  if (ageMilliseconds > 5 * 60 * 1000 || ageMilliseconds < -60 * 1000) {
    throw new BadRequestException(
      'The captured location is stale. Capture your current location and try again.',
    );
  }
  return parsed;
}

function isSelfServiceAttendanceMode(
  value: AttendanceMode,
): value is
  | typeof AttendanceMode.OFFICE
  | typeof AttendanceMode.REMOTE
  | typeof AttendanceMode.HYBRID {
  return (
    value === AttendanceMode.OFFICE ||
    value === AttendanceMode.REMOTE ||
    value === AttendanceMode.HYBRID
  );
}

function resolveDefaultSelfServiceAttendanceMode(
  workMode: EmployeeWorkMode | null | undefined,
  allowedModes: AttendanceMode[],
) {
  const preferred =
    workMode === EmployeeWorkMode.REMOTE
      ? AttendanceMode.REMOTE
      : workMode === EmployeeWorkMode.HYBRID
        ? AttendanceMode.HYBRID
        : AttendanceMode.OFFICE;

  if (
    allowedModes.includes(preferred) &&
    isSelfServiceAttendanceMode(preferred)
  ) {
    return preferred;
  }

  return (
    allowedModes.find(isSelfServiceAttendanceMode) ?? AttendanceMode.OFFICE
  );
}

function isAttendanceCreateConflict(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

function validateImportFile(file: UploadedFile | undefined) {
  if (!file) {
    throw new BadRequestException(
      'CSV file is required for attendance import.',
    );
  }

  if (
    !ATTENDANCE_IMPORT_MIME_TYPES.includes(file.mimetype) &&
    !file.originalname.toLowerCase().endsWith('.csv')
  ) {
    throw new BadRequestException(
      'Attendance import currently supports CSV files only.',
    );
  }

  // The multipart limit on the controller is the real bound — multer aborts the
  // stream before the body is allocated. This is the second check, for a caller
  // that reaches the service by another route, and because the parse below does
  // `buffer.toString('utf8')`, which holds the file twice for a moment.
  if (file.size > UPLOAD_LIMITS.spreadsheet) {
    throw new AppError('FILE_TOO_LARGE', {
      message: 'The attendance import file exceeds the maximum allowed size.',
    });
  }

  if (file.size === 0) {
    throw new BadRequestException('The attendance import file is empty.');
  }

  return file;
}

type ParsedCsvRow = {
  rowNumber: number;
  values: Record<string, string>;
};

function parseCsv(content: string): ParsedCsvRow[] {
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    throw new BadRequestException(
      'Attendance CSV must include a header row and at least one data row.',
    );
  }

  const headers = splitCsvLine(lines[0]).map((header) => header.trim());

  return lines.slice(1).map((line, index) => {
    const values = splitCsvLine(line);
    const record: Record<string, string> = {};
    headers.forEach((header, headerIndex) => {
      record[header] = values[headerIndex]?.trim() ?? '';
    });
    return {
      rowNumber: index + 2,
      values: record,
    };
  });
}

function splitCsvLine(line: string) {
  const values: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];

    if (character === '"') {
      if (inQuotes && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (character === ',' && !inQuotes) {
      values.push(current);
      current = '';
      continue;
    }

    current += character;
  }

  values.push(current);
  return values;
}

function resolveEmployeeFromImportRow(
  row: ParsedCsvRow,
  employeeByCode: Map<string, { id: string; employeeCode: string }>,
  employeeByEmail: Map<string, { id: string; workEmail?: string | null }>,
) {
  const employeeCode = row.values.employeeCode?.toLowerCase();
  const workEmail = row.values.workEmail?.toLowerCase();

  if (employeeCode && employeeByCode.has(employeeCode)) {
    return employeeByCode.get(employeeCode) ?? null;
  }

  if (workEmail && employeeByEmail.has(workEmail)) {
    return employeeByEmail.get(workEmail) ?? null;
  }

  return null;
}

function parseAttendanceMode(value: string | undefined) {
  switch ((value ?? '').trim().toUpperCase()) {
    case 'REMOTE':
      return AttendanceMode.REMOTE;
    case 'HYBRID':
      return AttendanceMode.HYBRID;
    case 'MACHINE':
      return AttendanceMode.MACHINE;
    case 'MANUAL':
      return AttendanceMode.MANUAL;
    case 'OFFICE':
    default:
      return AttendanceMode.OFFICE;
  }
}

function parseAttendanceStatus(value: string | undefined) {
  const normalized = (value ?? '').trim().toUpperCase();
  if (!normalized) {
    return null;
  }

  if (normalized in AttendanceEntryStatus) {
    return normalized as AttendanceEntryStatus;
  }

  return null;
}

function parseNumber(value: string | undefined) {
  if (!value?.trim()) {
    return undefined;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function mapCorrectionApprovalStatus(status: AttendanceCorrectionStatus) {
  switch (status) {
    case AttendanceCorrectionStatus.APPROVED:
      return ApprovalRequestStatus.APPROVED;
    case AttendanceCorrectionStatus.REJECTED:
      return ApprovalRequestStatus.REJECTED;
    case AttendanceCorrectionStatus.RETURNED:
      return ApprovalRequestStatus.RETURNED;
    case AttendanceCorrectionStatus.CANCELLED:
      return ApprovalRequestStatus.CANCELLED;
    case AttendanceCorrectionStatus.DRAFT:
      return ApprovalRequestStatus.DRAFT;
    default:
      return ApprovalRequestStatus.PENDING;
  }
}

function mapCorrectionStepStatus(status: AttendanceCorrectionStatus) {
  switch (status) {
    case AttendanceCorrectionStatus.APPROVED:
      return GenericApprovalStepStatus.APPROVED;
    case AttendanceCorrectionStatus.REJECTED:
      return GenericApprovalStepStatus.REJECTED;
    case AttendanceCorrectionStatus.RETURNED:
      return GenericApprovalStepStatus.RETURNED;
    case AttendanceCorrectionStatus.CANCELLED:
      return GenericApprovalStepStatus.SKIPPED;
    case AttendanceCorrectionStatus.DRAFT:
      return GenericApprovalStepStatus.NOT_STARTED;
    default:
      return GenericApprovalStepStatus.PENDING;
  }
}

function mapCorrectionAssignmentStatus(status: AttendanceCorrectionStatus) {
  switch (status) {
    case AttendanceCorrectionStatus.APPROVED:
      return ApprovalAssignmentStatus.APPROVED;
    case AttendanceCorrectionStatus.REJECTED:
      return ApprovalAssignmentStatus.REJECTED;
    case AttendanceCorrectionStatus.RETURNED:
      return ApprovalAssignmentStatus.RETURNED;
    case AttendanceCorrectionStatus.CANCELLED:
      return ApprovalAssignmentStatus.SUPERSEDED;
    default:
      return ApprovalAssignmentStatus.PENDING;
  }
}

function currentDateKey() {
  return new Date().toISOString().slice(0, 10);
}

function validDailyAttendanceHours(checkIn: Date, checkOut: Date) {
  const minutes = differenceInMinutes(checkOut, checkIn);
  return minutes > 0 && minutes <= 24 * 60 ? minutes / 60 : 0;
}

/**
 * Columns the attendance importer reads from each CSV row. Kept next to the
 * import path so the template and the parser cannot drift apart.
 */
const ATTENDANCE_IMPORT_TEMPLATE_COLUMNS = [
  'employeeCode',
  'workEmail',
  'date',
  'checkInTime',
  'checkOutTime',
  'attendanceMode',
  'status',
  'officeLocationId',
  'remoteLatitude',
  'remoteLongitude',
  'remoteAddressText',
  'checkInNote',
  'checkOutNote',
  'workSummary',
  'notes',
  'machineDeviceId',
] as const;
