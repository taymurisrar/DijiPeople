import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, SecurityAccessLevel, SecurityPrivilege } from '@prisma/client';
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import { TENANT_FEATURE_KEYS } from '../../common/constants/tenant-features';
import { TenantEntitlementService } from '../../common/security/tenant-entitlement.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { resolveEffectiveAccessLevel } from '../../common/security/rbac-query-scope';
import { AuditService } from '../audit/audit.service';
import { ProjectsService } from '../projects/projects.service';
import type {
  CreateRetainerDto,
  RetainerAsOfQueryDto,
  UpdateRetainerDto,
} from './dto/work-retainers.dto';
import {
  intervalMonthsFor,
  periodBounds,
  periodOn,
  retainerBalance,
  windowsCollide,
} from './retainer-math';
import { reconcileEvidence } from './utilization-math';
import { loadEvidence } from './work-evidence.loader';
import {
  WorkPlanningService,
  assertPeopleReach,
} from './work-planning.service';
import { zoneDayKey, zonedMidnight } from './work-zone';
import { WorkZoneService } from './work-zone.service';

/*
 * DP-MASTER WP-15.S2 residual 2. Recurring retainer periods on a project.
 *
 * The retainer row hangs off the Project (which already carries the customer and the
 * RETAINER billing type): no second agreement record is created. Hours are readable
 * with the reach work planning needs; the allocated VALUE and the money consumed
 * against it are readable only behind project-costs.read (ADR-0033) and written only
 * behind project-costs.manage. A response from a route that does not hold that
 * privilege never contains the value, the currency or any rate.
 *
 * Period boundaries are calendar dates cut into instants in the tenant's default
 * work-schedule zone (else the tenant zone): the period containing a daylight-saving
 * change is a day shorter or longer in hours, and nothing is lost or counted twice.
 */
const AUDIT = {
  CREATED: 'PROJECT_RETAINER_CREATED',
  UPDATED: 'PROJECT_RETAINER_UPDATED',
  DELETED: 'PROJECT_RETAINER_DELETED',
} as const;

const day = (d: Date) => d.toISOString().slice(0, 10);
const problem = (code: string, message: string): never => {
  throw new BadRequestException({ code, message });
};

function calendarDate(value: string, field: string): Date {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value ||
    parsed.getUTCFullYear() < 2000 ||
    parsed.getUTCFullYear() > 2100
  ) {
    problem('WORK_RETAINER_DATE_INVALID', `${field} is not a valid date.`);
  }
  return parsed;
}

type Row = Prisma.ProjectRetainerGetPayload<Record<string, never>>;

/** What a caller may see of a retainer row. The value is project-costs.read only. */
function present(row: Row, withValue: boolean) {
  return {
    id: row.id,
    projectId: row.projectId,
    period: row.period,
    intervalMonths: row.intervalMonths,
    anchorDate: day(row.anchorDate),
    allocatedHours:
      row.allocatedMinutes === null
        ? null
        : Number((row.allocatedMinutes / 60).toFixed(2)),
    carryOver: row.carryOver,
    effectiveFrom: day(row.effectiveFrom),
    effectiveTo: row.effectiveTo ? day(row.effectiveTo) : null,
    ...(withValue
      ? {
          contractReference: row.contractReference,
          allocatedValue: row.allocatedValue
            ? row.allocatedValue.toFixed(2)
            : null,
          currency: row.currency,
        }
      : {}),
  };
}

@Injectable()
export class WorkRetainersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly planning: WorkPlanningService,
    private readonly zones: WorkZoneService,
    private readonly audit: AuditService,
    private readonly entitlements: TenantEntitlementService,
  ) {}

  /** The commercial fields are Enterprise: offered only where work-intelligence is. */
  private commercialOffered(tenantId: string) {
    return this.entitlements.isOffered(tenantId, [
      TENANT_FEATURE_KEYS.WORK_INTELLIGENCE,
    ]);
  }

  /** Whether this caller may be SHOWN the commercial fields of a retainer. */
  private async mayShowCommercial(user: AuthenticatedUser) {
    return (
      this.costLevel(user, SecurityPrivilege.READ) !==
        SecurityAccessLevel.NONE &&
      (await this.commercialOffered(user.tenantId))
    );
  }

  private costLevel(user: AuthenticatedUser, privilege: SecurityPrivilege) {
    return resolveEffectiveAccessLevel(
      user,
      ENTITY_KEYS.PROJECT_COSTS,
      privilege,
    );
  }

  /** The retainer in force on a date plus its period bounds, in the work zone. */
  async resolvePeriod(tenantId: string, projectId: string, asOfLabel: string) {
    const zone = await this.zones.tenantWorkZone(tenantId);
    const rows = await this.prisma.projectRetainer.findMany({
      where: {
        tenantId,
        projectId,
        effectiveFrom: { lte: calendarDate(asOfLabel, 'asOf') },
        OR: [
          { effectiveTo: null },
          { effectiveTo: { gte: calendarDate(asOfLabel, 'asOf') } },
        ],
      },
      orderBy: { effectiveFrom: 'desc' },
      take: 1,
    });
    const retainer = rows[0] ?? null;
    if (!retainer) return { zone, retainer: null, period: null };
    const months = retainer.intervalMonths;
    const bounds = periodOn(day(retainer.anchorDate), months, asOfLabel);
    return {
      zone,
      retainer,
      period: {
        ...bounds,
        startsAt: new Date(zonedMidnight(bounds.startLabel, zone)),
        endsAt: new Date(zonedMidnight(bounds.endLabel, zone)),
      },
    };
  }

  /** Recognised, reconciled minutes on the project inside [from, to), cut in `zone`. */
  async consumedMinutes(
    tenantId: string,
    projectId: string,
    from: Date,
    to: Date,
    zone: string,
  ) {
    const people = await this.planning.peopleOnProject(
      tenantId,
      projectId,
      from,
      to,
    );
    const { byEmployee, truncated } = await loadEvidence(
      this.prisma,
      tenantId,
      people,
      from,
      to,
    );
    let minutes = 0;
    for (const id of people) {
      const person = byEmployee.get(id)!;
      const reconciliation = reconcileEvidence({
        from,
        to,
        timesheet: person.approvedTimesheet,
        contributions: person.verifiedContributions,
        timeZone: zone,
      });
      for (const row of reconciliation.rows) {
        if (row.projectId === projectId) minutes += row.countedMinutes;
      }
    }
    return { minutes, truncated };
  }

  private today(zone: string) {
    return zoneDayKey(Date.now(), zone);
  }

  /** Hours consumed and remaining in the period holding `asOf`. No value, ever. */
  async consumption(
    user: AuthenticatedUser,
    projectId: string,
    query: RetainerAsOfQueryDto,
  ) {
    assertPeopleReach(user);
    const project = await this.projects.findByIdForUser(user, projectId);
    const tenantId = user.tenantId;
    const zone = await this.zones.tenantWorkZone(tenantId);
    const asOf = query.asOf ?? this.today(zone);
    const { retainer, period } = await this.resolvePeriod(
      tenantId,
      projectId,
      asOf,
    );
    if (!retainer || !period) {
      return {
        projectId,
        projectName: project.name,
        zone,
        retainer: {
          available: false as const,
          reason: 'UNAVAILABLE_NO_RETAINER' as const,
        },
      };
    }
    const current = await this.consumedMinutes(
      tenantId,
      projectId,
      period.startsAt,
      period.endsAt,
      zone,
    );
    // Carry-over looks one period back, and only inside the retainer's own window.
    let previous: number | null = null;
    if (retainer.carryOver !== 'NONE') {
      const prior = periodBounds(
        day(retainer.anchorDate),
        retainer.intervalMonths,
        period.index - 1,
      );
      if (prior.endLabel > day(retainer.effectiveFrom)) {
        previous = (
          await this.consumedMinutes(
            tenantId,
            projectId,
            new Date(zonedMidnight(prior.startLabel, zone)),
            new Date(zonedMidnight(prior.endLabel, zone)),
            zone,
          )
        ).minutes;
      }
    }
    return {
      projectId,
      projectName: project.name,
      zone,
      retainer: {
        available: true as const,
        ...present(retainer, false),
        period: {
          startsOn: period.startLabel,
          endsBefore: period.endLabel,
          startsAt: period.startsAt.toISOString(),
          endsAt: period.endsAt.toISOString(),
          // 23, 24 or 25 per day across a clock change; the hours show it.
          lengthHours:
            (period.endsAt.getTime() - period.startsAt.getTime()) / 3_600_000,
        },
        balance: retainerBalance({
          allocatedMinutes: retainer.allocatedMinutes,
          carryOver: retainer.carryOver,
          consumedMinutes: current.minutes,
          previousConsumedMinutes: previous,
        }),
        basis:
          'RECOGNISED_APPROVED_TIMESHEET_AND_VERIFIED_CONTRIBUTIONS_ON_THE_PROJECT',
      },
      truncated: current.truncated,
    };
  }

  async list(user: AuthenticatedUser, projectId: string) {
    await this.projects.findByIdForUser(user, projectId);
    const rows = await this.prisma.projectRetainer.findMany({
      where: { tenantId: user.tenantId, projectId },
      orderBy: { effectiveFrom: 'desc' },
      take: 200,
    });
    const withValue = await this.mayShowCommercial(user);
    return { retainers: rows.map((r) => present(r, withValue)) };
  }

  /**
   * Every retainer write is a financial act (ITEM-0258): the controller already needs
   * project-costs.manage, and this re-checks the resolved level so a custom role that
   * reaches the route another way is still refused. The commercial fields are further
   * Enterprise-only.
   */
  private async assertTermsWrite(
    user: AuthenticatedUser,
    touchesCommercial: boolean,
  ) {
    if (
      this.costLevel(user, SecurityPrivilege.MANAGE) ===
      SecurityAccessLevel.NONE
    ) {
      throw new ForbiddenException({
        code: 'WORK_RETAINER_VALUE_REQUIRES_PROJECT_COSTS',
        message:
          'Retainer terms are managed by someone who manages project costs.',
      });
    }
    if (touchesCommercial) {
      await this.entitlements.assertEntitled(
        user.tenantId,
        [TENANT_FEATURE_KEYS.WORK_INTELLIGENCE],
        'work-retainer-setup',
      );
    }
  }

  async create(
    user: AuthenticatedUser,
    projectId: string,
    dto: CreateRetainerDto,
  ) {
    await this.projects.findByIdForUser(user, projectId);
    const hasValue =
      dto.allocatedValue !== undefined ||
      dto.currency !== undefined ||
      dto.contractReference !== undefined;
    await this.assertTermsWrite(user, hasValue);
    const months = intervalMonthsFor(dto.period, dto.intervalMonths);
    if (months === null) {
      problem(
        'WORK_RETAINER_INTERVAL_INVALID',
        'An interval of 1 to 12 months is required.',
      );
    }
    if (dto.allocatedHours === undefined && dto.allocatedValue === undefined) {
      problem(
        'WORK_RETAINER_ALLOCATION_REQUIRED',
        'Give the hours, the value, or both.',
      );
    }
    if ((dto.allocatedValue === undefined) !== (dto.currency === undefined)) {
      problem(
        'WORK_RETAINER_CURRENCY_REQUIRED',
        'A value and its currency go together.',
      );
    }
    const anchor = calendarDate(dto.anchorDate, 'anchorDate');
    const from = calendarDate(dto.effectiveFrom, 'effectiveFrom');
    const to = dto.effectiveTo
      ? calendarDate(dto.effectiveTo, 'effectiveTo')
      : null;
    if (to && to < from) {
      problem(
        'WORK_RETAINER_WINDOW_INVALID',
        'The end date is before the start date.',
      );
    }
    const withValue = await this.mayShowCommercial(user);
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT "id" FROM "Project"
          WHERE "id" = ${projectId} AND "tenantId" = ${user.tenantId}
          FOR UPDATE`;
        const existing = await tx.projectRetainer.findMany({
          where: { tenantId: user.tenantId, projectId },
          select: { effectiveFrom: true, effectiveTo: true },
        });
        const next = {
          effectiveFrom: dto.effectiveFrom,
          effectiveTo: dto.effectiveTo ?? null,
        };
        if (
          existing.some((e) =>
            windowsCollide(
              {
                effectiveFrom: day(e.effectiveFrom),
                effectiveTo: e.effectiveTo ? day(e.effectiveTo) : null,
              },
              next,
            ),
          )
        ) {
          throw new ConflictException({
            code: 'WORK_RETAINER_WINDOW_OVERLAP',
            message: 'A retainer is already in force over part of that window.',
          });
        }
        const created = await tx.projectRetainer.create({
          data: {
            tenantId: user.tenantId,
            projectId,
            period: dto.period,
            intervalMonths: months!,
            anchorDate: anchor,
            allocatedMinutes:
              dto.allocatedHours === undefined
                ? null
                : Math.round(dto.allocatedHours * 60),
            allocatedValue:
              dto.allocatedValue === undefined
                ? null
                : new Prisma.Decimal(dto.allocatedValue),
            currency: dto.currency ?? null,
            contractReference: dto.contractReference || null,
            carryOver: dto.carryOver ?? 'NONE',
            effectiveFrom: from,
            effectiveTo: to,
            createdById: user.userId,
            updatedById: user.userId,
          },
        });
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.CREATED,
            entityType: 'ProjectRetainer',
            entityId: created.id,
            beforeSnapshot: null,
            afterSnapshot: present(created, true),
          },
          tx,
        );
        return {
          retainer: present(created, withValue),
        };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'WORK_RETAINER_WINDOW_OVERLAP',
          message: 'A retainer already begins on that date.',
        });
      }
      throw error;
    }
  }

  async update(
    user: AuthenticatedUser,
    projectId: string,
    id: string,
    dto: UpdateRetainerDto,
  ) {
    await this.projects.findByIdForUser(user, projectId);
    await this.assertTermsWrite(
      user,
      dto.allocatedValue !== undefined ||
        dto.currency !== undefined ||
        dto.contractReference !== undefined,
    );
    const row = await this.prisma.projectRetainer.findFirst({
      where: { id, tenantId: user.tenantId, projectId },
    });
    if (!row) throw new NotFoundException('Retainer not found.');
    const to = dto.effectiveTo
      ? calendarDate(dto.effectiveTo, 'effectiveTo')
      : undefined;
    if (to && to < row.effectiveFrom) {
      problem(
        'WORK_RETAINER_WINDOW_INVALID',
        'The end date is before the start date.',
      );
    }
    const withValue = await this.mayShowCommercial(user);
    return this.prisma.$transaction(async (tx) => {
      await tx.projectRetainer.updateMany({
        where: { id, tenantId: user.tenantId, projectId },
        data: {
          ...(dto.allocatedHours !== undefined
            ? { allocatedMinutes: Math.round(dto.allocatedHours * 60) }
            : {}),
          ...(dto.allocatedValue !== undefined
            ? { allocatedValue: new Prisma.Decimal(dto.allocatedValue) }
            : {}),
          ...(dto.currency !== undefined ? { currency: dto.currency } : {}),
          ...(dto.contractReference !== undefined
            ? { contractReference: dto.contractReference || null }
            : {}),
          ...(dto.carryOver !== undefined ? { carryOver: dto.carryOver } : {}),
          ...(to ? { effectiveTo: to } : {}),
          updatedById: user.userId,
        },
      });
      const after = await tx.projectRetainer.findFirstOrThrow({
        where: { id, tenantId: user.tenantId, projectId },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.UPDATED,
          entityType: 'ProjectRetainer',
          entityId: id,
          beforeSnapshot: present(row, true),
          afterSnapshot: present(after, true),
        },
        tx,
      );
      return { retainer: present(after, withValue) };
    });
  }

  async remove(user: AuthenticatedUser, projectId: string, id: string) {
    await this.projects.findByIdForUser(user, projectId);
    await this.assertTermsWrite(user, false);
    const row = await this.prisma.projectRetainer.findFirst({
      where: { id, tenantId: user.tenantId, projectId },
    });
    if (!row) throw new NotFoundException('Retainer not found.');
    await this.prisma.$transaction(async (tx) => {
      await tx.projectRetainer.deleteMany({
        where: { id, tenantId: user.tenantId, projectId },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.DELETED,
          entityType: 'ProjectRetainer',
          entityId: id,
          beforeSnapshot: present(row, true),
          afterSnapshot: null,
        },
        tx,
      );
    });
    return { deleted: true };
  }
}
