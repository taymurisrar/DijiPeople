import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  SecurityAccessLevel,
  SecurityPrivilege,
  WorkAssetAssigneeKind,
  WorkAssetAssignmentEnd,
  WorkAssetCondition,
  WorkAssetMaintenanceStatus,
  WorkAssetMaintenanceType,
  WorkAssetReminderKind,
  WorkAssetReportKind,
  WorkAssetReportOutcome,
  WorkAssetReportStatus,
  WorkAssetStatus,
  WorkIncidentKind,
  WorkIncidentSeverity,
} from '@prisma/client';
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { resolveEffectiveAccessLevel } from '../../common/security/rbac-query-scope';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  buildWiredWorkflowEvent,
  workflowTransitionId,
  type WiredWorkflowEventId,
} from '../workflows/workflow-registry';
import type {
  CloseAssetReportDto,
  CreateAssetReportDto,
  CreateMaintenanceScheduleDto,
  ListAssetReportsDto,
  ListMaintenanceSchedulesDto,
  UpdateMaintenanceScheduleDto,
} from './dto/work-asset-care.dto';

/*
 * DP-MASTER WP-14.S5. The care of equipment over its life: recurring maintenance plans,
 * warranty and maintenance reminders, and loss or damage reports.
 *
 * - A schedule PLANS ordinary maintenance rows (unique per schedule and date, so a second pass
 *   or a second instance plans nothing twice). A completed maintenance row stays immutable:
 *   the schedule only ever adds new planned ones.
 * - A reminder is recorded in WorkAssetReminder before it is sent, so it is sent once however
 *   often the pass runs. It is addressed to the people who keep the asset, never to the
 *   holder alone.
 * - A report records and routes. It NEVER deducts pay or touches payroll: whether anyone is
 *   charged is a decision for people, outside this module. A HIGH or CRITICAL report also
 *   raises a work incident so it is investigated by the existing process.
 */
const AUDIT = {
  SCHEDULE_CREATED: 'WORK_ASSET_SCHEDULE_CREATED',
  SCHEDULE_UPDATED: 'WORK_ASSET_SCHEDULE_UPDATED',
  MAINTENANCE_PLANNED: 'WORK_ASSET_MAINTENANCE_PLANNED',
  REPORT_FILED: 'WORK_ASSET_REPORT_FILED',
  REPORT_CLOSED: 'WORK_ASSET_REPORT_CLOSED',
} as const;

export const WARRANTY_LEAD_DAYS = 30;
const DAY_MS = 86_400_000;
const INCIDENT_SEVERITIES: WorkIncidentSeverity[] = [
  WorkIncidentSeverity.HIGH,
  WorkIncidentSeverity.CRITICAL,
];

export type CarePass = {
  planned: number;
  maintenanceReminders: number;
  warrantyReminders: number;
};

const SCHEDULE_SELECT = {
  id: true,
  assetId: true,
  type: true,
  title: true,
  intervalDays: true,
  nextDueOn: true,
  leadDays: true,
  isActive: true,
  version: true,
  createdAt: true,
  asset: { select: { key: true, name: true } },
} satisfies Prisma.WorkAssetMaintenanceScheduleSelect;

const REPORT_SELECT = {
  id: true,
  assetId: true,
  kind: true,
  severity: true,
  description: true,
  occurredOn: true,
  reportedByEmployeeId: true,
  holderEmployeeId: true,
  status: true,
  outcome: true,
  closureNote: true,
  closedAt: true,
  incidentId: true,
  version: true,
  createdAt: true,
  asset: { select: { key: true, name: true } },
} satisfies Prisma.WorkAssetReportSelect;

function problem(code: string, message: string): never {
  throw new BadRequestException({ code, message });
}

function conflict(code: string, message: string): never {
  throw new ConflictException({ code, message });
}

/** A calendar date at UTC midnight, from a Date. */
function dayOf(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

@Injectable()
export class WorkAssetCareService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  private wide(user: AuthenticatedUser, privilege: SecurityPrivilege) {
    const level = resolveEffectiveAccessLevel(
      user,
      ENTITY_KEYS.WORK_ASSETS,
      privilege,
    );
    return (
      level === SecurityAccessLevel.ORGANIZATION ||
      level === SecurityAccessLevel.TENANT
    );
  }

  private assertWide(user: AuthenticatedUser) {
    if (!this.wide(user, SecurityPrivilege.MANAGE)) {
      throw new ForbiddenException(
        'Only the people who keep the asset register can do that.',
      );
    }
  }

  /** The pass the timer runs, for the caller's own tenant, on demand. */
  runNow(user: AuthenticatedUser) {
    this.assertWide(user);
    return this.runForTenant(user.tenantId, new Date(), user.userId);
  }

  private async me(user: AuthenticatedUser) {
    return this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, userId: user.userId, isDeleted: false },
      select: { id: true },
    });
  }

  private async activeAsset(tenantId: string, assetId: string) {
    const asset = await this.prisma.workAsset.findFirst({
      where: { id: assetId, tenantId },
      select: {
        id: true,
        key: true,
        name: true,
        status: true,
        condition: true,
        ownerEmployeeId: true,
        createdById: true,
      },
    });
    if (!asset) throw new NotFoundException('Asset was not found.');
    return asset;
  }

  /* ---------- schedules ---------- */

  async createSchedule(
    user: AuthenticatedUser,
    dto: CreateMaintenanceScheduleDto,
  ) {
    const asset = await this.activeAsset(user.tenantId, dto.assetId);
    if (asset.status !== WorkAssetStatus.ACTIVE) {
      conflict('WORK_ASSET_RETIRED', 'A retired asset takes nothing new.');
    }
    const firstDue = dayOf(new Date(dto.firstDueOn));
    if (firstDue.getTime() < dayOf(new Date()).getTime()) {
      problem(
        'WORK_ASSET_SCHEDULE_DATE',
        'The first due date cannot be in the past.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.workAssetMaintenanceSchedule.create({
        data: {
          tenantId: user.tenantId,
          assetId: asset.id,
          type: dto.type as WorkAssetMaintenanceType,
          title: dto.title.trim(),
          intervalDays: dto.intervalDays,
          nextDueOn: firstDue,
          leadDays: dto.leadDays ?? 7,
          createdById: user.userId,
        },
        select: SCHEDULE_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.SCHEDULE_CREATED,
          entityType: 'WorkAssetMaintenanceSchedule',
          entityId: created.id,
          afterSnapshot: { ...created },
        },
        tx,
      );
      return created;
    });
  }

  async updateSchedule(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateMaintenanceScheduleDto,
  ) {
    const before = await this.prisma.workAssetMaintenanceSchedule.findFirst({
      where: { id, tenantId: user.tenantId },
      select: SCHEDULE_SELECT,
    });
    if (!before) throw new NotFoundException('Schedule was not found.');
    const data: Prisma.WorkAssetMaintenanceScheduleUpdateManyMutationInput = {};
    if (dto.title !== undefined) data.title = dto.title.trim();
    if (dto.intervalDays !== undefined) data.intervalDays = dto.intervalDays;
    if (dto.leadDays !== undefined) data.leadDays = dto.leadDays;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (dto.nextDueOn !== undefined)
      data.nextDueOn = dayOf(new Date(dto.nextDueOn));
    if (Object.keys(data).length === 0) {
      problem('WORK_ASSET_SCHEDULE_NOTHING', 'Nothing was changed.');
    }
    return this.prisma.$transaction(async (tx) => {
      const moved = await tx.workAssetMaintenanceSchedule.updateMany({
        where: { id, tenantId: user.tenantId, version: dto.expectedVersion },
        data: { ...data, version: { increment: 1 } },
      });
      if (moved.count !== 1) {
        conflict(
          'WORK_ASSET_SCHEDULE_VERSION',
          'This schedule was changed by someone else. Reload and try again.',
        );
      }
      const after = await tx.workAssetMaintenanceSchedule.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: SCHEDULE_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.SCHEDULE_UPDATED,
          entityType: 'WorkAssetMaintenanceSchedule',
          entityId: id,
          beforeSnapshot: { ...before },
          afterSnapshot: { ...after },
        },
        tx,
      );
      return after;
    });
  }

  async listSchedules(
    user: AuthenticatedUser,
    query: ListMaintenanceSchedulesDto,
  ) {
    const where: Prisma.WorkAssetMaintenanceScheduleWhereInput = {
      tenantId: user.tenantId,
      ...(query.assetId ? { assetId: query.assetId } : {}),
      ...(query.active ? { isActive: query.active === 'true' } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.workAssetMaintenanceSchedule.findMany({
        where,
        select: SCHEDULE_SELECT,
        orderBy: [{ nextDueOn: 'asc' }, { id: 'asc' }],
        take: query.take ?? 50,
        skip: query.skip ?? 0,
      }),
      this.prisma.workAssetMaintenanceSchedule.count({ where }),
    ]);
    return { total, items };
  }

  /* ---------- the planning and reminder pass ---------- */

  /** Who is told about an asset: the owner and whoever registered it, never the pass itself. */
  private async keeperUserIds(
    tenantId: string,
    asset: { ownerEmployeeId: string | null; createdById: string | null },
    extra: Array<string | null> = [],
  ) {
    const owner = asset.ownerEmployeeId
      ? await this.prisma.employee.findFirst({
          where: { id: asset.ownerEmployeeId, tenantId, isDeleted: false },
          select: { userId: true },
        })
      : null;
    return [
      ...new Set(
        [owner?.userId ?? null, asset.createdById, ...extra].filter(
          (id): id is string => !!id,
        ),
      ),
    ];
  }

  /**
   * Records the reminder and enqueues its notification in ONE transaction, so a reminder is
   * either sent exactly once or not recorded at all. Returns false when an earlier pass
   * already sent it. Nobody to tell means nothing is recorded, so a later pass (after an
   * owner is named) still sends it.
   */
  private async claimAndSend(input: {
    tenantId: string;
    assetId: string;
    kind: 'WARRANTY_EXPIRING' | 'MAINTENANCE_DUE';
    dueOn: Date;
    eventId: WiredWorkflowEventId;
    relatedEntityId: string;
    recordNumber: string;
    recipientUserIds: string[];
    message: string;
    transitionKey: string;
  }): Promise<boolean> {
    if (input.recipientUserIds.length === 0) return false;
    const event = buildWiredWorkflowEvent(input.eventId, {
      tenantId: input.tenantId,
      actorUserId: null,
      relatedEntityId: input.relatedEntityId,
      relatedRecordNumber: input.recordNumber,
      transitionId: workflowTransitionId(
        input.transitionKey,
        input.relatedEntityId,
      ),
      metadata: {
        recipientUserIds: input.recipientUserIds,
        message: input.message,
        targetUrl: '/work/assets',
      },
    });
    class AlreadySent extends Error {}
    let enqueued = false;
    try {
      await this.prisma.$transaction(async (tx) => {
        try {
          await tx.workAssetReminder.create({
            data: {
              tenantId: input.tenantId,
              assetId: input.assetId,
              kind: input.kind as WorkAssetReminderKind,
              dueOn: dayOf(input.dueOn),
            },
          });
        } catch (error) {
          if (isUniqueViolation(error)) throw new AlreadySent('already sent');
          throw error;
        }
        enqueued = await this.notifications.enqueueWorkflowEventInTransaction(
          tx,
          event,
        );
      });
    } catch (error) {
      if (error instanceof AlreadySent) return false;
      throw error;
    }
    await this.notifications.emit({ ...event, workflowEnqueued: enqueued });
    return true;
  }

  /** Fire-and-record for a report: the report row is already durable, so no claim row. */
  private async notifyReport(
    tenantId: string,
    reportId: string,
    recordNumber: string,
    recipientUserIds: string[],
    message: string,
  ) {
    const event = buildWiredWorkflowEvent('WORK_ASSET_REPORT_FILED', {
      tenantId,
      actorUserId: null,
      relatedEntityId: reportId,
      relatedRecordNumber: recordNumber,
      transitionId: workflowTransitionId('report-filed', reportId),
      metadata: { recipientUserIds, message, targetUrl: '/work/assets' },
    });
    let enqueued = false;
    await this.prisma.$transaction(async (tx) => {
      enqueued = await this.notifications.enqueueWorkflowEventInTransaction(
        tx,
        event,
      );
    });
    await this.notifications.emit({ ...event, workflowEnqueued: enqueued });
  }

  /**
   * One pass for one tenant. Idempotent: planned maintenance is unique per schedule and
   * date, and each reminder is claimed by a unique row before it is sent.
   */
  async runForTenant(
    tenantId: string,
    now: Date = new Date(),
    actorUserId: string | null = null,
  ): Promise<CarePass> {
    const result: CarePass = {
      planned: 0,
      maintenanceReminders: 0,
      warrantyReminders: 0,
    };
    const today = dayOf(now);

    const schedules = await this.prisma.workAssetMaintenanceSchedule.findMany({
      where: {
        tenantId,
        isActive: true,
        nextDueOn: { lte: addDays(today, 90) },
        asset: { status: WorkAssetStatus.ACTIVE },
      },
      select: {
        id: true,
        type: true,
        title: true,
        intervalDays: true,
        nextDueOn: true,
        leadDays: true,
        createdById: true,
        asset: {
          select: {
            id: true,
            key: true,
            name: true,
            ownerEmployeeId: true,
            createdById: true,
          },
        },
      },
    });
    for (const schedule of schedules) {
      if (addDays(schedule.nextDueOn, -schedule.leadDays) > today) continue;
      const due = schedule.nextDueOn;
      let planned: { id: string } | null = null;
      try {
        planned = await this.prisma.$transaction(async (tx) => {
          const row = await tx.workAssetMaintenance.create({
            data: {
              tenantId,
              assetId: schedule.asset.id,
              type: schedule.type,
              status: WorkAssetMaintenanceStatus.PLANNED,
              plannedFor: due,
              notes: schedule.title,
              scheduleId: schedule.id,
              createdById: actorUserId,
            },
            select: { id: true },
          });
          await tx.workAssetMaintenanceSchedule.updateMany({
            where: { id: schedule.id, tenantId, nextDueOn: due },
            data: {
              nextDueOn: addDays(due, schedule.intervalDays),
              version: { increment: 1 },
            },
          });
          await this.audit.log(
            {
              tenantId,
              actorUserId,
              action: AUDIT.MAINTENANCE_PLANNED,
              entityType: 'WorkAssetMaintenance',
              entityId: row.id,
              afterSnapshot: {
                scheduleId: schedule.id,
                assetId: schedule.asset.id,
                plannedFor: due,
              },
            },
            tx,
          );
          return row;
        });
      } catch (error) {
        // Planned by another instance between the read and the write: nothing to do, but
        // the schedule must still move on if that instance has not advanced it yet.
        if (!isUniqueViolation(error)) throw error;
        await this.prisma.workAssetMaintenanceSchedule.updateMany({
          where: { id: schedule.id, tenantId, nextDueOn: due },
          data: {
            nextDueOn: addDays(due, schedule.intervalDays),
            version: { increment: 1 },
          },
        });
      }
      if (!planned) continue;
      result.planned += 1;
      const people = await this.keeperUserIds(tenantId, schedule.asset, [
        schedule.createdById,
      ]);
      if (
        await this.claimAndSend({
          tenantId,
          assetId: schedule.asset.id,
          kind: 'MAINTENANCE_DUE',
          dueOn: due,
          eventId: 'WORK_ASSET_MAINTENANCE_DUE',
          relatedEntityId: planned.id,
          recordNumber: schedule.asset.key,
          recipientUserIds: people,
          message: `${schedule.asset.name} (${schedule.asset.key}): ${schedule.title} is due on ${due.toISOString().slice(0, 10)}.`,
          transitionKey: 'maintenance-due',
        })
      ) {
        result.maintenanceReminders += 1;
      }
    }

    const expiring = await this.prisma.workAsset.findMany({
      where: {
        tenantId,
        status: WorkAssetStatus.ACTIVE,
        warrantyExpiresOn: {
          gte: today,
          lte: addDays(today, WARRANTY_LEAD_DAYS),
        },
      },
      select: {
        id: true,
        key: true,
        name: true,
        ownerEmployeeId: true,
        createdById: true,
        warrantyExpiresOn: true,
      },
    });
    for (const asset of expiring) {
      const ends = dayOf(asset.warrantyExpiresOn as Date);
      const people = await this.keeperUserIds(tenantId, asset);
      if (
        await this.claimAndSend({
          tenantId,
          assetId: asset.id,
          kind: 'WARRANTY_EXPIRING',
          dueOn: ends,
          eventId: 'WORK_ASSET_WARRANTY_EXPIRING',
          relatedEntityId: asset.id,
          recordNumber: asset.key,
          recipientUserIds: people,
          message: `${asset.name} (${asset.key}): the warranty ends on ${ends.toISOString().slice(0, 10)}.`,
          transitionKey: `warranty-${ends.toISOString().slice(0, 10)}`,
        })
      ) {
        result.warrantyReminders += 1;
      }
    }
    return result;
  }

  /* ---------- loss and damage reports ---------- */

  async fileReport(user: AuthenticatedUser, dto: CreateAssetReportDto) {
    const asset = await this.activeAsset(user.tenantId, dto.assetId);
    if (asset.status !== WorkAssetStatus.ACTIVE) {
      conflict('WORK_ASSET_RETIRED', 'A retired asset takes no new report.');
    }
    const me = await this.me(user);
    if (!me) throw new ForbiddenException('Only a person can file a report.');
    const holder = await this.prisma.workAssetAssignment.findFirst({
      where: {
        tenantId: user.tenantId,
        assetId: asset.id,
        endsAt: null,
        assigneeKind: WorkAssetAssigneeKind.EMPLOYEE,
      },
      select: { assigneeId: true },
    });
    const holds = holder?.assigneeId === me.id;
    if (!holds && !this.wide(user, SecurityPrivilege.MANAGE)) {
      // Not the holder and not a keeper: the asset is not theirs to report on.
      throw new NotFoundException('Asset was not found.');
    }
    const occurredOn = dayOf(new Date(dto.occurredOn));
    if (occurredOn.getTime() > dayOf(new Date()).getTime()) {
      problem(
        'WORK_ASSET_REPORT_DATE',
        'It cannot have happened in the future.',
      );
    }
    const raise = INCIDENT_SEVERITIES.includes(
      dto.severity as WorkIncidentSeverity,
    );
    const created = await this.prisma.$transaction(async (tx) => {
      const incident = raise
        ? await tx.workIncident.create({
            data: {
              tenantId: user.tenantId,
              kind: WorkIncidentKind.INCIDENT,
              severity: dto.severity as WorkIncidentSeverity,
              title:
                `${dto.kind === 'LOSS' ? 'Asset lost' : 'Asset damaged'}: ${asset.name} (${asset.key})`.slice(
                  0,
                  200,
                ),
              description: dto.description,
              occurredAt: occurredOn,
              assetId: asset.id,
              reporterEmployeeId: me.id,
            },
            select: { id: true },
          })
        : null;
      const row = await tx.workAssetReport.create({
        data: {
          tenantId: user.tenantId,
          assetId: asset.id,
          kind: dto.kind as WorkAssetReportKind,
          severity: dto.severity as WorkIncidentSeverity,
          description: dto.description,
          occurredOn,
          reportedByEmployeeId: me.id,
          holderEmployeeId: holder?.assigneeId ?? null,
          incidentId: incident?.id ?? null,
        },
        select: REPORT_SELECT,
      });
      // A damaged item is shown as damaged on the register at once; a keeper's own
      // later correction still goes through the ordinary edit.
      if (
        dto.kind === 'DAMAGE' &&
        asset.condition !== WorkAssetCondition.DAMAGED
      ) {
        await tx.workAsset.updateMany({
          where: { id: asset.id, tenantId: user.tenantId },
          data: {
            condition: WorkAssetCondition.DAMAGED,
            version: { increment: 1 },
          },
        });
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.REPORT_FILED,
          entityType: 'WorkAssetReport',
          entityId: row.id,
          afterSnapshot: { ...row },
        },
        tx,
      );
      return row;
    });
    const people = await this.keeperUserIds(user.tenantId, asset);
    const recipients = people.filter((id) => id !== user.userId);
    if (recipients.length) {
      await this.notifyReport(
        user.tenantId,
        created.id,
        asset.key,
        recipients,
        `${asset.name} (${asset.key}) was reported ${dto.kind === 'LOSS' ? 'lost' : 'damaged'}.`,
      );
    }
    return created;
  }

  private async visibleReportWhere(
    user: AuthenticatedUser,
  ): Promise<Prisma.WorkAssetReportWhereInput> {
    if (this.wide(user, SecurityPrivilege.MANAGE)) {
      return { tenantId: user.tenantId };
    }
    const me = await this.me(user);
    return {
      tenantId: user.tenantId,
      reportedByEmployeeId: me?.id ?? '00000000-0000-0000-0000-000000000000',
    };
  }

  async listReports(user: AuthenticatedUser, query: ListAssetReportsDto) {
    const where: Prisma.WorkAssetReportWhereInput = {
      AND: [
        await this.visibleReportWhere(user),
        ...(query.assetId ? [{ assetId: query.assetId }] : []),
        ...(query.status
          ? [{ status: query.status as WorkAssetReportStatus }]
          : []),
      ],
    };
    const [items, total] = await Promise.all([
      this.prisma.workAssetReport.findMany({
        where,
        select: REPORT_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: query.take ?? 50,
        skip: query.skip ?? 0,
      }),
      this.prisma.workAssetReport.count({ where }),
    ]);
    return { total, items };
  }

  async getReport(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.workAssetReport.findFirst({
      where: { AND: [await this.visibleReportWhere(user), { id }] },
      select: REPORT_SELECT,
    });
    if (!row) throw new NotFoundException('Report was not found.');
    return row;
  }

  async closeReport(
    user: AuthenticatedUser,
    id: string,
    dto: CloseAssetReportDto,
  ) {
    // Deciding what became of an asset (writing it off, retiring it) is for the keepers with
    // organisation reach, not for a manager who only reaches their own unit.
    this.assertWide(user);
    const before = await this.prisma.workAssetReport.findFirst({
      where: { id, tenantId: user.tenantId },
      select: {
        ...REPORT_SELECT,
        asset: { select: { key: true, name: true, status: true } },
      },
    });
    if (!before) throw new NotFoundException('Report was not found.');
    if (before.status !== WorkAssetReportStatus.OPEN) {
      conflict('WORK_ASSET_REPORT_CLOSED', 'This report is already closed.');
    }
    if (
      dto.outcome === 'RECOVERED' &&
      before.kind !== WorkAssetReportKind.LOSS
    ) {
      problem(
        'WORK_ASSET_REPORT_OUTCOME',
        'Only a lost asset can be recovered.',
      );
    }
    if (
      dto.outcome === 'REPAIRED' &&
      before.kind !== WorkAssetReportKind.DAMAGE
    ) {
      problem(
        'WORK_ASSET_REPORT_OUTCOME',
        'Only a damaged asset can be repaired.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const moved = await tx.workAssetReport.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          status: WorkAssetReportStatus.OPEN,
          version: dto.expectedVersion,
        },
        data: {
          status: WorkAssetReportStatus.CLOSED,
          outcome: dto.outcome as WorkAssetReportOutcome,
          closureNote: dto.note,
          closedAt: new Date(),
          closedById: user.userId,
          version: { increment: 1 },
        },
      });
      if (moved.count !== 1) {
        conflict(
          'WORK_ASSET_REPORT_VERSION',
          'This report was changed by someone else. Reload and try again.',
        );
      }
      const now = new Date();
      if (dto.outcome === 'REPAIRED') {
        await tx.workAsset.updateMany({
          where: { id: before.assetId, tenantId: user.tenantId },
          data: {
            condition: WorkAssetCondition.GOOD,
            version: { increment: 1 },
          },
        });
      }
      if (dto.outcome === 'WRITTEN_OFF' || dto.outcome === 'REPLACED') {
        // The asset leaves the register the way a retirement does: any open assignment
        // ends with it, so clearance no longer waits for something that cannot come back.
        const retired = await tx.workAsset.updateMany({
          where: {
            id: before.assetId,
            tenantId: user.tenantId,
            status: WorkAssetStatus.ACTIVE,
          },
          data: {
            status: WorkAssetStatus.RETIRED,
            retiredAt: now,
            retiredById: user.userId,
            retireReason: `Closed report: ${dto.note}`.slice(0, 500),
            version: { increment: 1 },
          },
        });
        if (retired.count === 1) {
          await tx.workAssetAssignment.updateMany({
            where: {
              tenantId: user.tenantId,
              assetId: before.assetId,
              endsAt: null,
            },
            data: {
              endsAt: now,
              endedById: user.userId,
              endReason: WorkAssetAssignmentEnd.RETIRED,
            },
          });
        }
      }
      const after = await tx.workAssetReport.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: REPORT_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.REPORT_CLOSED,
          entityType: 'WorkAssetReport',
          entityId: id,
          beforeSnapshot: { status: before.status, outcome: before.outcome },
          afterSnapshot: { status: after.status, outcome: after.outcome },
        },
        tx,
      );
      return after;
    });
  }
}
