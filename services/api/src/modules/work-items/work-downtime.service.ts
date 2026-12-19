import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  SecurityPrivilege,
  WorkBlockerCause,
  WorkAssetStatus,
  WorkDowntimeKind,
  WorkDowntimeReviewStatus,
  WorkDowntimeStatus,
} from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { employeeScopeWhere } from '../../common/security/employee-scope';
import {
  mergeIntervals,
  totalMinutes,
  type Interval,
} from '../contributions/contribution-math';
import { AuditService } from '../audit/audit.service';
import type {
  CreateDowntimeDto,
  DowntimeSummaryDto,
  ListDowntimeDto,
  ReportDowntimeDto,
  UpdateDowntimeDto,
} from './dto/work-downtime.dto';
import { WorkItemsService } from './work-items.service';

/*
 * DP-MASTER WP-38.S3. Equipment and asset downtime: an interval in which people could
 * not work for a reason that is not their effort.
 *
 * What it does, and what it does not:
 *   - It REDUCES NET CAPACITY of the people it affects (work-utilization reads these
 *     rows and removes the working minutes they cover, as a union), and it is reported
 *     inside blockedMinutes beside effort. It is never netted out of recognised effort.
 *   - The cause starts UNDETERMINED and is set by a reviewer who is not one of the
 *     people the outage stopped. The system never infers it; no figure names blame.
 *   - Affected people are resolved when the event is written (explicit people plus the
 *     owner and contributors of the affected work) so a later reassignment cannot
 *     rewrite whose capacity an outage reduced.
 *   - Who may see or record one follows the caller's access level on employees: an
 *     event is visible to whoever reaches at least one affected person, and to the one
 *     who recorded it. People outside the caller's reach are counted, never named.
 *   - Nothing is deleted. An event entered in error is voided, with a reason.
 */
const AUDIT = {
  RECORDED: 'WORK_DOWNTIME_RECORDED',
  UPDATED: 'WORK_DOWNTIME_UPDATED',
  CAUSE: 'WORK_DOWNTIME_CAUSE_SET',
  VOIDED: 'WORK_DOWNTIME_VOIDED',
  REPORTED: 'WORK_DOWNTIME_REPORTED',
  CONFIRMED: 'WORK_DOWNTIME_CONFIRMED',
  REJECTED: 'WORK_DOWNTIME_REJECTED',
} as const;

const MAX_SPAN_DAYS = 90;
const MAX_SUMMARY_DAYS = 366;
const SUMMARY_ROW_LIMIT = 5_000;

const SELECT = {
  id: true,
  assetName: true,
  assetCode: true,
  assetId: true,
  kind: true,
  cause: true,
  causeSetById: true,
  reason: true,
  startsAt: true,
  endsAt: true,
  scheduleId: true,
  shiftTemplateId: true,
  affectedEmployeeIds: true,
  affectedWorkItemIds: true,
  status: true,
  reviewStatus: true,
  reviewedById: true,
  reviewedAt: true,
  reviewNote: true,
  voidedAt: true,
  voidReason: true,
  reportedById: true,
  version: true,
  createdAt: true,
} satisfies Prisma.WorkDowntimeEventSelect;

type Row = Prisma.WorkDowntimeEventGetPayload<{ select: typeof SELECT }>;

function problem(code: string, message: string): never {
  throw new BadRequestException({ code, message });
}

@Injectable()
export class WorkDowntimeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly items: WorkItemsService,
  ) {}

  /** Which employees the caller reaches: null = none, undefined = every one. */
  private async reachableIds(user: AuthenticatedUser, ids: string[]) {
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    if (scope === null) return new Set<string>();
    if (!ids.length) return new Set<string>();
    const rows = await this.prisma.employee.findMany({
      where: {
        AND: [
          { tenantId: user.tenantId, isDeleted: false, id: { in: ids } },
          scope,
        ],
      },
      select: { id: true },
    });
    return new Set(rows.map((r) => r.id));
  }

  /** The one visibility clause the list, the detail and the summary share. */
  private async accessWhere(
    user: AuthenticatedUser,
  ): Promise<Prisma.WorkDowntimeEventWhereInput> {
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    const own = { reportedById: user.userId };
    if (scope === null) return own;
    if (Object.keys(scope).length === 0) return {};
    const people = await this.prisma.employee.findMany({
      where: { AND: [{ tenantId: user.tenantId }, scope] },
      select: { id: true },
      take: 10_000,
    });
    return {
      OR: [own, { affectedEmployeeIds: { hasSome: people.map((p) => p.id) } }],
    };
  }

  private async present(user: AuthenticatedUser, rows: Row[]) {
    const all = [...new Set(rows.flatMap((r) => r.affectedEmployeeIds))];
    const reach = await this.reachableIds(user, all);
    const people = reach.size
      ? await this.prisma.employee.findMany({
          where: { tenantId: user.tenantId, id: { in: [...reach] } },
          select: { id: true, firstName: true, lastName: true },
        })
      : [];
    const names = new Map(
      people.map((p) => [p.id, `${p.firstName} ${p.lastName}`.trim()]),
    );
    const scheduleIds = [
      ...new Set(rows.map((r) => r.scheduleId).filter((x): x is string => !!x)),
    ];
    const schedules = scheduleIds.length
      ? await this.prisma.workSchedule.findMany({
          where: { tenantId: user.tenantId, id: { in: scheduleIds } },
          select: { id: true, name: true },
        })
      : [];
    const scheduleName = new Map(schedules.map((s) => [s.id, s.name]));
    const now = Date.now();
    return rows.map((row) => {
      const visible = row.affectedEmployeeIds.filter((id) => reach.has(id));
      const { affectedEmployeeIds, ...rest } = row;
      return {
        ...rest,
        scheduleName: row.scheduleId
          ? (scheduleName.get(row.scheduleId) ?? null)
          : null,
        ongoing: row.endsAt === null && row.status === 'ACTIVE',
        durationMinutes: Math.max(
          0,
          Math.round(
            ((row.endsAt?.getTime() ?? now) - row.startsAt.getTime()) / 60_000,
          ),
        ),
        affectedCount: affectedEmployeeIds.length,
        affected: visible.map((id) => ({
          employeeId: id,
          name: names.get(id) ?? '',
        })),
        affectedHidden: affectedEmployeeIds.length - visible.length,
      };
    });
  }

  private async visibleRow(user: AuthenticatedUser, id: string) {
    const access = await this.accessWhere(user);
    const row = await this.prisma.workDowntimeEvent.findFirst({
      where: { AND: [{ id, tenantId: user.tenantId }, access] },
      select: SELECT,
    });
    if (!row) throw new NotFoundException('Downtime event was not found.');
    return row;
  }

  /**
   * Nobody reviews a record about themselves (WP-38.S3 owner decision C). Closing an
   * outage early, restating it, voiding it or judging its cause all change how much
   * capacity the affected people lose, so each is refused to someone the outage names.
   */
  private async assertNotAffected(
    user: AuthenticatedUser,
    row: Row,
    code: string,
    message: string,
  ) {
    const party = await this.prisma.employee.findFirst({
      where: {
        tenantId: user.tenantId,
        userId: user.userId,
        id: { in: row.affectedEmployeeIds },
      },
      select: { id: true },
    });
    if (party) throw new ForbiddenException({ code, message });
  }

  /**
   * A reviewed report (confirmed or rejected) is immutable except by void, and a report
   * still waiting for review is decided before it is edited.
   */
  private assertEditable(row: Row) {
    if (row.reviewStatus === WorkDowntimeReviewStatus.PENDING_REVIEW) {
      throw new ConflictException({
        code: 'WORK_DOWNTIME_PENDING_REVIEW',
        message: 'Confirm or reject this report before changing it.',
      });
    }
    if (row.reviewedAt !== null) {
      throw new ConflictException({
        code: 'WORK_DOWNTIME_REVIEWED',
        message: 'A reviewed report cannot be changed; void it instead.',
      });
    }
  }

  private assertSpan(startsAt: Date, endsAt: Date | null) {
    if (endsAt === null) return;
    if (!(endsAt > startsAt)) {
      problem(
        'WORK_DOWNTIME_PERIOD_INVALID',
        'An outage must end after it starts.',
      );
    }
    if (endsAt.getTime() - startsAt.getTime() > MAX_SPAN_DAYS * 86_400_000) {
      problem(
        'WORK_DOWNTIME_PERIOD_INVALID',
        `An outage covers at most ${MAX_SPAN_DAYS} days.`,
      );
    }
  }

  async create(user: AuthenticatedUser, dto: CreateDowntimeDto) {
    const startsAt = new Date(dto.startsAt);
    const endsAt = dto.endsAt ? new Date(dto.endsAt) : null;
    this.assertSpan(startsAt, endsAt);

    if (dto.scheduleId) {
      const schedule = await this.prisma.workSchedule.findFirst({
        where: { id: dto.scheduleId, tenantId: user.tenantId },
        select: { id: true },
      });
      if (!schedule)
        problem('WORK_DOWNTIME_SCHEDULE_INVALID', 'Schedule not found.');
    }
    if (dto.shiftTemplateId) {
      const shift = await this.prisma.shiftTemplate.findFirst({
        where: { id: dto.shiftTemplateId, tenantId: user.tenantId },
        select: { id: true, workScheduleId: true },
      });
      if (!shift) problem('WORK_DOWNTIME_SHIFT_INVALID', 'Shift not found.');
      if (
        dto.scheduleId &&
        shift.workScheduleId &&
        shift.workScheduleId !== dto.scheduleId
      ) {
        problem(
          'WORK_DOWNTIME_SHIFT_INVALID',
          'That shift belongs to another schedule.',
        );
      }
    }

    // A register asset wins over free text: the name and code are a snapshot of it, so
    // history reads the same after a rename, and a retired asset takes no new outage.
    let assetName = dto.assetName?.trim() ?? '';
    let assetCode: string | null = dto.assetCode?.trim() || null;
    if (dto.assetId) {
      const asset = await this.prisma.workAsset.findFirst({
        where: { id: dto.assetId, tenantId: user.tenantId },
        select: { id: true, key: true, name: true, status: true },
      });
      if (!asset) problem('WORK_DOWNTIME_ASSET_INVALID', 'Asset not found.');
      if (asset.status !== WorkAssetStatus.ACTIVE) {
        throw new ConflictException({
          code: 'WORK_ASSET_RETIRED',
          message: 'A retired asset takes no new outage.',
        });
      }
      assetName = asset.name;
      assetCode = asset.key;
    }

    const explicit = [...new Set(dto.employeeIds ?? [])];
    if (explicit.length) {
      const reach = await this.reachableIds(user, explicit);
      if (explicit.some((id) => !reach.has(id))) {
        problem(
          'WORK_DOWNTIME_EMPLOYEE_INVALID',
          'An affected person was not found.',
        );
      }
    }
    const workItemIds = [...new Set(dto.workItemIds ?? [])];
    let fromWork: string[] = [];
    if (workItemIds.length) {
      const visible = await this.items.visibilityFilter(user);
      const found =
        visible === null
          ? []
          : await this.prisma.workItem.findMany({
              where: {
                AND: [
                  { tenantId: user.tenantId, id: { in: workItemIds } },
                  visible,
                ],
              },
              select: {
                id: true,
                ownerEmployeeId: true,
                contributors: { select: { employeeId: true } },
              },
            });
      if (found.length !== workItemIds.length) {
        problem(
          'WORK_DOWNTIME_WORK_ITEM_INVALID',
          'An affected work item was not found.',
        );
      }
      fromWork = found.flatMap((w) => [
        ...(w.ownerEmployeeId ? [w.ownerEmployeeId] : []),
        ...w.contributors.map((c) => c.employeeId),
      ]);
    }
    const affected = [...new Set([...explicit, ...fromWork])];
    if (!affected.length) {
      problem(
        'WORK_DOWNTIME_NO_AFFECTED_PEOPLE',
        'Name the people or the work the outage stopped.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const created = await tx.workDowntimeEvent.create({
        data: {
          tenantId: user.tenantId,
          assetName,
          assetCode,
          assetId: dto.assetId ?? null,
          kind: dto.kind as WorkDowntimeKind,
          reason: dto.reason.trim(),
          startsAt,
          endsAt,
          // Recorded by someone with authority over the people it names: nothing to review.
          reviewStatus: WorkDowntimeReviewStatus.CONFIRMED,
          scheduleId: dto.scheduleId ?? null,
          shiftTemplateId: dto.shiftTemplateId ?? null,
          affectedEmployeeIds: affected,
          affectedWorkItemIds: workItemIds,
          reportedById: user.userId,
        },
        select: SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.RECORDED,
          entityType: 'WorkDowntimeEvent',
          entityId: created.id,
          afterSnapshot: { ...created },
        },
        tx,
      );
      return (await this.present(user, [created]))[0];
    });
  }

  /**
   * An employee reports their own outage. It names the caller and nobody else, it is
   * written PENDING_REVIEW, and until a reviewer confirms it no figure reads it.
   */
  async report(user: AuthenticatedUser, dto: ReportDowntimeDto) {
    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);
    this.assertSpan(startsAt, endsAt);
    if (endsAt.getTime() > Date.now() + 5 * 60_000) {
      problem(
        'WORK_DOWNTIME_PERIOD_INVALID',
        'A report covers an outage that has already ended.',
      );
    }
    const self = await this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, userId: user.userId, isDeleted: false },
      select: { id: true },
    });
    if (!self) {
      throw new ForbiddenException({
        code: 'WORK_DOWNTIME_NO_EMPLOYEE',
        message: 'Only an employee can report downtime.',
      });
    }
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.workDowntimeEvent.create({
        data: {
          tenantId: user.tenantId,
          assetName: dto.assetName.trim(),
          assetCode: dto.assetCode?.trim() || null,
          kind: dto.kind as WorkDowntimeKind,
          reason: dto.reason.trim(),
          startsAt,
          endsAt,
          reviewStatus: WorkDowntimeReviewStatus.PENDING_REVIEW,
          affectedEmployeeIds: [self.id],
          affectedWorkItemIds: [],
          reportedById: user.userId,
        },
        select: SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.REPORTED,
          entityType: 'WorkDowntimeEvent',
          entityId: created.id,
          afterSnapshot: { ...created },
        },
        tx,
      );
      return (await this.present(user, [created]))[0];
    });
  }

  /** The caller's own reports and their review status; nobody else's. */
  async mine(user: AuthenticatedUser, query: ListDowntimeDto) {
    const where: Prisma.WorkDowntimeEventWhereInput = {
      tenantId: user.tenantId,
      reportedById: user.userId,
      ...(query.reviewStatus
        ? { reviewStatus: query.reviewStatus as WorkDowntimeReviewStatus }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.workDowntimeEvent.findMany({
        where,
        select: SELECT,
        orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
        take: query.take ?? 50,
        skip: query.skip ?? 0,
      }),
      this.prisma.workDowntimeEvent.count({ where }),
    ]);
    return { items: await this.present(user, rows), total };
  }

  /** Confirm a self-report, so it counts. */
  async confirm(user: AuthenticatedUser, id: string, note?: string) {
    return this.decide(user, id, WorkDowntimeReviewStatus.CONFIRMED, note);
  }

  /** Reject a self-report: kept with the reviewer's note, counted nowhere. */
  async reject(user: AuthenticatedUser, id: string, note: string) {
    return this.decide(user, id, WorkDowntimeReviewStatus.REJECTED, note);
  }

  private async decide(
    user: AuthenticatedUser,
    id: string,
    decision: WorkDowntimeReviewStatus,
    note?: string,
  ) {
    const before = await this.visibleRow(user, id);
    if (
      before.reviewStatus !== WorkDowntimeReviewStatus.PENDING_REVIEW ||
      before.status !== WorkDowntimeStatus.ACTIVE
    ) {
      throw new ConflictException({
        code: 'WORK_DOWNTIME_NOT_PENDING',
        message: 'This report is not waiting for review.',
      });
    }
    // Nobody decides a report about themselves, nor one they filed.
    await this.assertNotAffected(
      user,
      before,
      'WORK_DOWNTIME_SELF_REVIEW',
      'A report that names you cannot be reviewed by you; another manager reviews it.',
    );
    if (before.reportedById === user.userId) {
      throw new ForbiddenException({
        code: 'WORK_DOWNTIME_SELF_REVIEW',
        message: 'You cannot review a report you filed.',
      });
    }
    return this.prisma.$transaction(async (tx) => {
      // Compare-and-set on the status, so two reviewers decide it once.
      const moved = await tx.workDowntimeEvent.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          status: WorkDowntimeStatus.ACTIVE,
          reviewStatus: WorkDowntimeReviewStatus.PENDING_REVIEW,
        },
        data: {
          reviewStatus: decision,
          reviewedById: user.userId,
          reviewedAt: new Date(),
          reviewNote: note?.trim() || null,
          version: { increment: 1 },
        },
      });
      if (moved.count !== 1) {
        throw new ConflictException({
          code: 'WORK_DOWNTIME_NOT_PENDING',
          message: 'This report was already reviewed.',
        });
      }
      const after = await tx.workDowntimeEvent.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action:
            decision === WorkDowntimeReviewStatus.CONFIRMED
              ? AUDIT.CONFIRMED
              : AUDIT.REJECTED,
          entityType: 'WorkDowntimeEvent',
          entityId: id,
          beforeSnapshot: { reviewStatus: before.reviewStatus },
          afterSnapshot: {
            reviewStatus: after.reviewStatus,
            reviewNote: after.reviewNote,
          },
        },
        tx,
      );
      return (await this.present(user, [after]))[0];
    });
  }

  async list(user: AuthenticatedUser, query: ListDowntimeDto) {
    const access = await this.accessWhere(user);
    const where: Prisma.WorkDowntimeEventWhereInput = {
      AND: [
        { tenantId: user.tenantId },
        access,
        ...(query.status
          ? [{ status: query.status as WorkDowntimeStatus }]
          : []),
        ...(query.reviewStatus
          ? [{ reviewStatus: query.reviewStatus as WorkDowntimeReviewStatus }]
          : []),
        ...(query.kind ? [{ kind: query.kind as WorkDowntimeKind }] : []),
        ...(query.scheduleId ? [{ scheduleId: query.scheduleId }] : []),
        ...(query.assetId ? [{ assetId: query.assetId }] : []),
        ...(query.ongoing === true
          ? [{ endsAt: null, status: WorkDowntimeStatus.ACTIVE }]
          : []),
        // Overlapping [from, to), not merely starting inside it.
        ...(query.to ? [{ startsAt: { lt: new Date(query.to) } }] : []),
        ...(query.from
          ? [
              {
                OR: [
                  { endsAt: null },
                  { endsAt: { gt: new Date(query.from) } },
                ],
              },
            ]
          : []),
      ],
    };
    const [rows, total] = await Promise.all([
      this.prisma.workDowntimeEvent.findMany({
        where,
        select: SELECT,
        orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
        take: query.take ?? 50,
        skip: query.skip ?? 0,
      }),
      this.prisma.workDowntimeEvent.count({ where }),
    ]);
    return { items: await this.present(user, rows), total };
  }

  async findOne(user: AuthenticatedUser, id: string) {
    const row = await this.visibleRow(user, id);
    return (await this.present(user, [row]))[0];
  }

  /** Close an ongoing outage, correct when it ended, or restate the reason. */
  async update(user: AuthenticatedUser, id: string, dto: UpdateDowntimeDto) {
    const before = await this.visibleRow(user, id);
    if (before.status !== WorkDowntimeStatus.ACTIVE) {
      throw new ConflictException({
        code: 'WORK_DOWNTIME_NOT_ACTIVE',
        message: 'A voided outage cannot be changed.',
      });
    }
    if (dto.endsAt === undefined && dto.reason === undefined) {
      problem('WORK_DOWNTIME_NOTHING_TO_CHANGE', 'Nothing to change.');
    }
    this.assertEditable(before);
    await this.assertNotAffected(
      user,
      before,
      'WORK_DOWNTIME_SELF_REVIEW',
      'An outage that names you cannot be changed by you; another manager reviews it.',
    );
    const endsAt =
      dto.endsAt !== undefined ? new Date(dto.endsAt) : before.endsAt;
    this.assertSpan(before.startsAt, endsAt);
    return this.prisma.$transaction(async (tx) => {
      // Compare-and-set on the version, so two people closing it at once close it once.
      const moved = await tx.workDowntimeEvent.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          status: WorkDowntimeStatus.ACTIVE,
          version: before.version,
        },
        data: {
          ...(dto.endsAt !== undefined ? { endsAt } : {}),
          ...(dto.reason !== undefined ? { reason: dto.reason.trim() } : {}),
          version: { increment: 1 },
        },
      });
      if (moved.count !== 1) {
        throw new ConflictException({
          code: 'WORK_DOWNTIME_CHANGED',
          message: 'The outage changed while you were editing it. Reload.',
        });
      }
      const after = await tx.workDowntimeEvent.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.UPDATED,
          entityType: 'WorkDowntimeEvent',
          entityId: id,
          beforeSnapshot: {
            endsAt: before.endsAt,
            reason: before.reason,
          },
          afterSnapshot: { endsAt: after.endsAt, reason: after.reason },
        },
        tx,
      );
      return (await this.present(user, [after]))[0];
    });
  }

  /** Record WHO or WHAT the outage is attributable to, by a reviewer. Never automatic. */
  async setCause(
    user: AuthenticatedUser,
    id: string,
    cause: string,
    note?: string,
  ) {
    const before = await this.visibleRow(user, id);
    if (before.status !== WorkDowntimeStatus.ACTIVE) {
      throw new ConflictException({
        code: 'WORK_DOWNTIME_NOT_ACTIVE',
        message: 'A voided outage cannot be changed.',
      });
    }
    // A cause is a judgement by a reviewer, not by someone the outage stopped. A report
    // nobody has confirmed has no cause to judge yet.
    if (before.reviewStatus !== WorkDowntimeReviewStatus.CONFIRMED) {
      throw new ConflictException({
        code: 'WORK_DOWNTIME_NOT_CONFIRMED',
        message: 'Only a confirmed outage takes a cause.',
      });
    }
    await this.assertNotAffected(
      user,
      before,
      'WORK_DOWNTIME_CAUSE_PARTY',
      'A cause is set by a reviewer, not by someone the outage affected.',
    );
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.workDowntimeEvent.update({
        where: { id },
        data: { cause: cause as WorkBlockerCause, causeSetById: user.userId },
        select: SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.CAUSE,
          entityType: 'WorkDowntimeEvent',
          entityId: id,
          beforeSnapshot: {
            cause: before.cause,
            causeSetById: before.causeSetById,
          },
          afterSnapshot: { cause: after.cause, note: note ?? null },
        },
        tx,
      );
      return (await this.present(user, [after]))[0];
    });
  }

  async voidEvent(user: AuthenticatedUser, id: string, reason: string) {
    const before = await this.visibleRow(user, id);
    await this.assertNotAffected(
      user,
      before,
      'WORK_DOWNTIME_SELF_REVIEW',
      'An outage that names you cannot be voided by you; another manager reviews it.',
    );
    return this.prisma.$transaction(async (tx) => {
      const voided = await tx.workDowntimeEvent.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          status: WorkDowntimeStatus.ACTIVE,
        },
        data: {
          status: WorkDowntimeStatus.VOIDED,
          voidedAt: new Date(),
          voidedById: user.userId,
          voidReason: reason.trim(),
          version: { increment: 1 },
        },
      });
      if (voided.count !== 1) {
        throw new ConflictException({
          code: 'WORK_DOWNTIME_NOT_ACTIVE',
          message: 'This outage is already voided.',
        });
      }
      const after = await tx.workDowntimeEvent.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.VOIDED,
          entityType: 'WorkDowntimeEvent',
          entityId: id,
          beforeSnapshot: { status: before.status },
          afterSnapshot: { status: after.status, voidReason: after.voidReason },
        },
        tx,
      );
      return (await this.present(user, [after]))[0];
    });
  }

  /**
   * Outage time by cause and by kind, over exactly the events the list shows this
   * caller. Each group is the UNION of its own intervals clipped to the period, so two
   * overlapping outages are one stretch of time, and the total is the union of all.
   * UNDETERMINED is its own group and is never reallocated.
   */
  async summary(user: AuthenticatedUser, query: DowntimeSummaryDto) {
    const from = new Date(query.from);
    const to = new Date(query.to);
    if (!(to > from))
      problem('WORK_DOWNTIME_PERIOD_INVALID', 'The period is empty.');
    if (to.getTime() - from.getTime() > MAX_SUMMARY_DAYS * 86_400_000) {
      problem(
        'WORK_DOWNTIME_PERIOD_INVALID',
        `A summary covers at most ${MAX_SUMMARY_DAYS} days.`,
      );
    }
    const access = await this.accessWhere(user);
    const rows = await this.prisma.workDowntimeEvent.findMany({
      where: {
        AND: [
          {
            tenantId: user.tenantId,
            status: WorkDowntimeStatus.ACTIVE,
            // Unreviewed and rejected reports are in no figure.
            reviewStatus: WorkDowntimeReviewStatus.CONFIRMED,
          },
          access,
          {
            startsAt: { lt: to },
            OR: [{ endsAt: null }, { endsAt: { gt: from } }],
          },
        ],
      },
      select: {
        cause: true,
        kind: true,
        startsAt: true,
        endsAt: true,
        assetId: true,
        assetName: true,
        assetCode: true,
      },
      take: SUMMARY_ROW_LIMIT,
    });
    const now = Date.now();
    const clip = (r: (typeof rows)[number]): Interval => ({
      start: Math.max(r.startsAt.getTime(), from.getTime()),
      end: Math.min(r.endsAt?.getTime() ?? now, to.getTime()),
    });
    const group = (key: 'cause' | 'kind') => {
      const map = new Map<string, Interval[]>();
      const counts = new Map<string, number>();
      for (const r of rows) {
        const list = map.get(r[key]) ?? [];
        list.push(clip(r));
        map.set(r[key], list);
        counts.set(r[key], (counts.get(r[key]) ?? 0) + 1);
      }
      return [...map.entries()]
        .map(([name, intervals]) => ({
          [key]: name,
          events: counts.get(name) ?? 0,
          minutes: totalMinutes(mergeIntervals(intervals)),
        }))
        .sort((a, b) => b.minutes - a.minutes);
    };
    // Optional: outage time per register asset, each the union of its own intervals.
    // Outages named only in free text are one UNLINKED group, never guessed into assets.
    const byAsset = () => {
      const map = new Map<
        string,
        {
          assetId: string | null;
          name: string;
          code: string | null;
          iv: Interval[];
        }
      >();
      for (const r of rows) {
        const key = r.assetId ?? 'UNLINKED';
        const entry = map.get(key) ?? {
          assetId: r.assetId,
          name: r.assetId ? r.assetName : 'Not in the register',
          code: r.assetId ? r.assetCode : null,
          iv: [],
        };
        entry.iv.push(clip(r));
        map.set(key, entry);
      }
      return [...map.values()]
        .map((e) => ({
          assetId: e.assetId,
          name: e.name,
          code: e.code,
          events: e.iv.length,
          minutes: totalMinutes(mergeIntervals(e.iv)),
        }))
        .sort((a, b) => b.minutes - a.minutes);
    };
    return {
      period: { from: from.toISOString(), to: to.toISOString() },
      definition: {
        minutes: 'UNION_OF_THE_GROUPS_INTERVALS_CLIPPED_TO_THE_PERIOD',
        cause:
          'RECORDED_BY_A_REVIEWER_NEVER_INFERRED_UNDETERMINED_IS_ITS_OWN_GROUP',
        effort: 'NEVER_SUBTRACTED_FROM_RECOGNISED_EFFORT',
      },
      events: rows.length,
      totalMinutes: totalMinutes(mergeIntervals(rows.map(clip))),
      byCause: group('cause'),
      byKind: group('kind'),
      ...(query.byAsset ? { byAsset: byAsset() } : {}),
      truncated: rows.length === SUMMARY_ROW_LIMIT,
    };
  }
}
