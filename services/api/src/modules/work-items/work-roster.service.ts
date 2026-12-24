import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, SecurityAccessLevel, SecurityPrivilege } from '@prisma/client';
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import { resolveEffectiveAccessLevel } from '../../common/security/rbac-query-scope';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  employeeScopeWhere,
  isTenantWide,
} from '../../common/security/employee-scope';
import { hasElevatedTenantRole } from '../../common/security/elevated-tenant-roles';
import { AuditService } from '../audit/audit.service';
import type {
  CoverageDto,
  CreateOpenShiftDto,
  CreateShiftSwapDto,
  DecideShiftSwapDto,
  DeleteRosterEntryDto,
  ListOpenShiftsDto,
  ListRosterDto,
  ListShiftSwapsDto,
  RespondShiftSwapDto,
  RosterPeriodDto,
  SwapCandidatesDto,
  UpsertRosterEntryDto,
} from './dto/work-roster.dto';
import { dateOnlyToDate, isValidDateOnly } from './work-duty-schedule';
import {
  addDays,
  daysBetween,
  describeDay,
  findConflict,
  shiftWindow,
  type EffectiveDay,
  type ShiftWindow,
} from './work-roster-rules';
import { loadCalendarFacts, isDayOff, isHalfDayHoliday } from './work-calendar';
import { loadScheduleFacts, type DbClient } from './work-schedule-capacity';

/*
 * DP-MASTER WP-09.S3. The roster: who works which shift on which day once manual
 * assignments, claimed open shifts and approved swaps are laid over the schedule
 * pattern, and the three ways those entries come about.
 *
 * A RosterEntry beats the pattern for that person-day, and loadScheduleFacts reads
 * it back, so capacity and "who owes a daily update" follow the roster with no
 * second calculation. Everything here is tenant-scoped from the caller; reach over
 * a person is the access level the caller's roles hold on EMPLOYEES (SELF for an
 * employee, wider for a manager or HR). Swaps and claims act on the caller's OWN
 * records, decided by employee identity in this service rather than by a wider key.
 *
 * Races are closed in the database, not hoped away: a claim, a respond, a decision
 * and a cancel are each ONE status-guarded UPDATE (compare-and-set), and everything
 * that writes a person's roster takes a per-person advisory lock first so two
 * transactions cannot each pass the overlap check against a world the other is
 * about to change.
 */
const AUDIT = {
  ENTRY_ASSIGNED: 'ROSTER_ENTRY_ASSIGNED',
  ENTRY_CLEARED: 'ROSTER_ENTRY_CLEARED',
  GOVERNED_EXCEPTION: 'ROSTER_GOVERNED_EXCEPTION',
  OPEN_SHIFT_CREATED: 'OPEN_SHIFT_CREATED',
  OPEN_SHIFT_CLAIMED: 'OPEN_SHIFT_CLAIMED',
  OPEN_SHIFT_CANCELLED: 'OPEN_SHIFT_CANCELLED',
  SWAP_REQUESTED: 'SHIFT_SWAP_REQUESTED',
  SWAP_ACCEPTED: 'SHIFT_SWAP_ACCEPTED',
  SWAP_DECLINED: 'SHIFT_SWAP_DECLINED',
  SWAP_APPROVED: 'SHIFT_SWAP_APPROVED',
  SWAP_REJECTED: 'SHIFT_SWAP_REJECTED',
  SWAP_INVALIDATED: 'SHIFT_SWAP_INVALIDATED',
  SWAP_CANCELLED: 'SHIFT_SWAP_CANCELLED',
} as const;

const MAX_DAYS = 62;
const PEOPLE_DEFAULT = 100;
const INACTIVE = ['TERMINATED', 'INACTIVE'] as const;

type Tx = Prisma.TransactionClient;
type Problem = { code: string; message: string };
type SwapWrite = {
  employeeId: string;
  day: string;
  /** Null = the person is off that day. */
  shiftTemplateId: string | null;
};
type SwapPlan =
  | { error: Problem; writes: [] }
  | { error: null; writes: SwapWrite[] };

const SHIFT_SELECT = {
  id: true,
  code: true,
  name: true,
  startTime: true,
  endTime: true,
  breakMinutes: true,
  expectedHours: true,
  timezone: true,
  isNightShift: true,
} satisfies Prisma.ShiftTemplateSelect;

type ShiftRow = Prisma.ShiftTemplateGetPayload<{ select: typeof SHIFT_SELECT }>;

function bad(code: string, message: string): never {
  throw new BadRequestException({ code, message });
}
function clash(code: string, message: string): never {
  throw new ConflictException({ code, message });
}
function forbid(code: string, message: string): never {
  throw new ForbiddenException({ code, message });
}

function fullName(p: { firstName: string; lastName: string }) {
  return `${p.firstName} ${p.lastName}`.trim();
}

function shiftMinutes(s: ShiftRow) {
  const hours = Number(s.expectedHours);
  return hours > 0 ? Math.round(hours * 60) : 0;
}

@Injectable()
export class WorkRosterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ---------------------------------------------------------------- helpers

  private range(q: RosterPeriodDto) {
    if (!isValidDateOnly(q.from) || !isValidDateOnly(q.to)) {
      bad('ROSTER_RANGE_INVALID', 'The dates are not valid calendar dates.');
    }
    if (q.from > q.to) {
      bad('ROSTER_RANGE_INVALID', 'The end date is before the start date.');
    }
    if (daysBetween(q.from, q.to).length > MAX_DAYS) {
      bad(
        'ROSTER_RANGE_TOO_LONG',
        `A roster period is at most ${MAX_DAYS} days.`,
      );
    }
    return { from: q.from, to: q.to };
  }

  private date(value: string, label: string): string {
    if (!isValidDateOnly(value)) {
      bad('ROSTER_DATE_INVALID', `${label} is not a valid calendar date.`);
    }
    return value;
  }

  private async ownEmployee(user: AuthenticatedUser) {
    return this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, userId: user.userId, isDeleted: false },
      select: {
        id: true,
        teamId: true,
        employmentStatus: true,
        firstName: true,
        lastName: true,
      },
    });
  }

  private async requireOwn(user: AuthenticatedUser) {
    const own = await this.ownEmployee(user);
    if (!own) {
      forbid(
        'ROSTER_NO_EMPLOYEE',
        'Your account is not linked to an employee record.',
      );
    }
    if ((INACTIVE as readonly string[]).includes(own.employmentStatus)) {
      forbid('ROSTER_EMPLOYEE_INACTIVE', 'Your employment is not active.');
    }
    return own;
  }

  private canException(user: AuthenticatedUser) {
    return (
      hasElevatedTenantRole(user) ||
      (user.permissionKeys ?? []).includes('roster.exception')
    );
  }

  private canManage(user: AuthenticatedUser) {
    return (
      hasElevatedTenantRole(user) ||
      (user.permissionKeys ?? []).includes('roster.manage')
    );
  }

  /** One employee, in the caller's reach at this privilege. Out of reach reads as absent. */
  private async reachable(
    user: AuthenticatedUser,
    employeeId: string,
    privilege: SecurityPrivilege,
  ) {
    const scope = employeeScopeWhere(user, privilege);
    if (scope === null) return null;
    return this.prisma.employee.findFirst({
      where: {
        AND: [
          { id: employeeId, tenantId: user.tenantId, isDeleted: false },
          scope,
        ],
      },
      select: {
        id: true,
        teamId: true,
        employmentStatus: true,
        firstName: true,
        lastName: true,
        employeeCode: true,
      },
    });
  }

  private async activeEmployee(db: DbClient, tenantId: string, id: string) {
    const row = await db.employee.findFirst({
      where: { id, tenantId, isDeleted: false },
      select: {
        id: true,
        userId: true,
        teamId: true,
        employmentStatus: true,
        firstName: true,
        lastName: true,
        employeeCode: true,
      },
    });
    if (!row) throw new NotFoundException('Employee was not found.');
    return row;
  }

  private isActive(status: string) {
    return !(INACTIVE as readonly string[]).includes(status);
  }

  private async shiftTemplate(db: DbClient, tenantId: string, id: string) {
    const row = await db.shiftTemplate.findFirst({
      where: { id, tenantId, isActive: true, status: 'ACTIVE' },
      select: SHIFT_SELECT,
    });
    if (!row) {
      throw new NotFoundException('Shift was not found or is not active.');
    }
    return row;
  }

  /** One transaction-scoped lock per person, taken in a fixed order so two writers cannot deadlock. */
  private async lockPeople(tx: Tx, tenantId: string, ids: string[]) {
    for (const id of [...new Set(ids)].sort()) {
      await tx.$executeRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`roster:${tenantId}:${id}`}))`,
      );
    }
  }

  private async facts(
    db: DbClient,
    tenantId: string,
    ids: string[],
    fromDay: string,
    toDay: string,
  ) {
    const from = dateOnlyToDate(fromDay);
    const to = dateOnlyToDate(addDays(toDay, 1));
    const schedules = await loadScheduleFacts(db, tenantId, ids, from, to);
    const calendar = await loadCalendarFacts(db, tenantId, ids, from, to);
    return { schedules, calendar };
  }

  private async onLeave(
    db: DbClient,
    tenantId: string,
    employeeId: string,
    day: string,
  ) {
    const { calendar } = await this.facts(db, tenantId, [employeeId], day, day);
    return isDayOff(calendar, employeeId, day).reason === 'LEAVE';
  }

  /**
   * Would these windows, laid over this person's roster, collide with a neighbouring
   * day (an overnight spilling in, or a late shift running out)? `overrides` maps a
   * day to the window the person would have there (null = off).
   */
  private async overlapAgainst(
    db: DbClient,
    tenantId: string,
    employeeId: string,
    overrides: Map<string, ShiftWindow | null>,
  ) {
    const changed = [...overrides.keys()].sort();
    const lo = addDays(changed[0], -1);
    const hi = addDays(changed[changed.length - 1], 1);
    const { schedules } = await this.facts(db, tenantId, [employeeId], lo, hi);
    const person = schedules.get(employeeId);
    const windows = new Map<string, ShiftWindow | null>();
    for (const day of daysBetween(lo, hi)) {
      windows.set(
        day,
        describeDay(person?.scheduleOn(day) ?? null, day).window,
      );
    }
    for (const [day, window] of overrides) windows.set(day, window);
    return findConflict(
      windows,
      changed.filter((d) => overrides.get(d)),
    );
  }

  private async names(tenantId: string, ids: string[]) {
    const unique = [...new Set(ids.filter(Boolean))];
    const rows = unique.length
      ? await this.prisma.employee.findMany({
          where: { tenantId, id: { in: unique } },
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
          },
        })
      : [];
    return new Map(
      rows.map((r) => [
        r.id,
        { fullName: fullName(r), employeeCode: r.employeeCode },
      ]),
    );
  }

  private presentDay(
    eff: EffectiveDay,
    overlay: 'LEAVE' | 'HOLIDAY' | 'HALF_HOLIDAY' | null,
    conflicts: string[],
  ) {
    return {
      date: eff.day,
      working: eff.working,
      minutes: eff.minutes,
      source: eff.source,
      rosteredOff: eff.rosteredOff,
      shiftId: eff.shiftId,
      shiftCode: eff.shiftCode,
      shiftName: eff.shiftName,
      startTime: eff.startTime,
      endTime: eff.endTime,
      timezone: eff.timezone,
      overlay,
      conflicts,
    };
  }

  /** The grid for these people over the period, conflicts and overlays included. */
  private async grid(
    tenantId: string,
    people: Array<{
      id: string;
      firstName: string;
      lastName: string;
      employeeCode: string;
      teamId: string | null;
    }>,
    from: string,
    to: string,
  ) {
    const ids = people.map((p) => p.id);
    const { schedules, calendar } = await this.facts(
      this.prisma,
      tenantId,
      ids,
      addDays(from, -1),
      addDays(to, 1),
    );
    return people.map((p) => {
      const person = schedules.get(p.id);
      const cache = new Map<string, EffectiveDay>();
      const eff = (day: string) => {
        let hit = cache.get(day);
        if (!hit) {
          hit = describeDay(person?.scheduleOn(day) ?? null, day);
          cache.set(day, hit);
        }
        return hit;
      };
      const days = daysBetween(from, to).map((day) => {
        const today = eff(day);
        const off = isDayOff(calendar, p.id, day);
        const overlay = off.off
          ? off.reason === 'LEAVE'
            ? ('LEAVE' as const)
            : ('HOLIDAY' as const)
          : isHalfDayHoliday(calendar, p.id, day)
            ? ('HALF_HOLIDAY' as const)
            : null;
        const conflicts: string[] = [];
        if (today.working) {
          if (off.off && off.reason === 'LEAVE')
            conflicts.push('LEAVE_ON_SHIFT');
          const prev = eff(addDays(day, -1));
          const next = eff(addDays(day, 1));
          if (
            today.window &&
            prev.window &&
            findConflict(
              new Map([
                [addDays(day, -1), prev.window],
                [day, today.window],
              ]),
              [day],
            )
          ) {
            conflicts.push('OVERLAP_PREVIOUS');
          }
          if (
            today.window &&
            next.window &&
            findConflict(
              new Map([
                [day, today.window],
                [addDays(day, 1), next.window],
              ]),
              [day],
            )
          ) {
            conflicts.push('OVERLAP_NEXT');
          }
        }
        return this.presentDay(today, overlay, conflicts);
      });
      return {
        employeeId: p.id,
        fullName: fullName(p),
        employeeCode: p.employeeCode,
        teamId: p.teamId,
        days,
      };
    });
  }

  // ------------------------------------------------------------------ reads

  async listShifts(user: AuthenticatedUser) {
    const rows = await this.prisma.shiftTemplate.findMany({
      where: { tenantId: user.tenantId, isActive: true, status: 'ACTIVE' },
      select: SHIFT_SELECT,
      orderBy: [{ code: 'asc' }],
      take: 200,
    });
    return {
      items: rows.map((s) => ({
        id: s.id,
        code: s.code,
        name: s.name,
        startTime: s.startTime,
        endTime: s.endTime,
        timezone: s.timezone,
        minutes: shiftMinutes(s),
        isNightShift: s.isNightShift,
      })),
    };
  }

  async list(user: AuthenticatedUser, query: ListRosterDto) {
    const { from, to } = this.range(query);
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    if (scope === null) return { period: { from, to }, people: [], total: 0 };
    const search = query.search?.trim();
    const where: Prisma.EmployeeWhereInput = {
      AND: [
        {
          tenantId: user.tenantId,
          isDeleted: false,
          employmentStatus: { notIn: [...INACTIVE] },
          ...(query.teamId ? { teamId: query.teamId } : {}),
          ...(search
            ? {
                OR: [
                  { firstName: { contains: search, mode: 'insensitive' } },
                  { lastName: { contains: search, mode: 'insensitive' } },
                  { employeeCode: { contains: search, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        scope,
      ],
    };
    const [rows, total] = await Promise.all([
      this.prisma.employee.findMany({
        where,
        select: {
          id: true,
          firstName: true,
          lastName: true,
          employeeCode: true,
          teamId: true,
        },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }],
        take: query.take ?? PEOPLE_DEFAULT,
      }),
      this.prisma.employee.count({ where }),
    ]);
    return {
      period: { from, to },
      people: await this.grid(user.tenantId, rows, from, to),
      total,
    };
  }

  async mine(user: AuthenticatedUser, query: RosterPeriodDto) {
    const { from, to } = this.range(query);
    const own = await this.ownEmployee(user);
    if (!own) return { period: { from, to }, person: null };
    const row = await this.prisma.employee.findFirstOrThrow({
      where: { id: own.id, tenantId: user.tenantId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        employeeCode: true,
        teamId: true,
      },
    });
    const [person] = await this.grid(user.tenantId, [row], from, to);
    return { period: { from, to }, person };
  }

  async coverage(user: AuthenticatedUser, query: CoverageDto) {
    const { from, to } = this.range(query);
    const scope = employeeScopeWhere(user, SecurityPrivilege.WRITE);
    const minimum = query.minimum;
    const people = scope
      ? await this.prisma.employee.findMany({
          where: {
            AND: [
              {
                tenantId: user.tenantId,
                isDeleted: false,
                employmentStatus: { notIn: [...INACTIVE] },
                ...(query.teamId ? { teamId: query.teamId } : {}),
              },
              scope,
            ],
          },
          select: { id: true },
          take: 5000,
        })
      : [];
    const ids = people.map((p) => p.id);
    const { schedules, calendar } = await this.facts(
      this.prisma,
      user.tenantId,
      ids,
      from,
      to,
    );
    const days = daysBetween(from, to).map((day) => {
      let rostered = 0;
      for (const id of ids) {
        const eff = describeDay(
          schedules.get(id)?.scheduleOn(day) ?? null,
          day,
        );
        if (!eff.working) continue;
        if (query.shiftTemplateId && eff.shiftId !== query.shiftTemplateId) {
          continue;
        }
        // Someone on approved leave or a full holiday is not covering the shift.
        if (isDayOff(calendar, id, day).off) continue;
        rostered += 1;
      }
      const shortfall = Math.max(0, minimum - rostered);
      return { date: day, rostered, minimum, shortfall, short: shortfall > 0 };
    });
    return { period: { from, to }, minimum, days };
  }

  // ----------------------------------------------------------------- entries

  async upsertEntry(user: AuthenticatedUser, dto: UpsertRosterEntryDto) {
    const tenantId = user.tenantId;
    const day = this.date(dto.forDate, 'The date');
    const off = dto.isOff === true;
    if (off === !!dto.shiftTemplateId) {
      bad(
        'ROSTER_ENTRY_INVALID',
        'Choose a shift, or mark the day off - exactly one of the two.',
      );
    }
    const reason = dto.reason?.trim();
    if (dto.governedException && !reason) {
      bad(
        'ROSTER_EXCEPTION_REASON_REQUIRED',
        'A governed exception needs a reason.',
      );
    }
    const person = await this.reachable(
      user,
      dto.employeeId,
      SecurityPrivilege.WRITE,
    );
    if (!person) throw new NotFoundException('Employee was not found.');
    if (!this.isActive(person.employmentStatus)) {
      clash(
        'ROSTER_EMPLOYEE_INACTIVE',
        'This person is no longer active, so they cannot be rostered.',
      );
    }
    const shift = dto.shiftTemplateId
      ? await this.shiftTemplate(this.prisma, tenantId, dto.shiftTemplateId)
      : null;

    return this.prisma.$transaction(async (tx) => {
      await this.lockPeople(tx, tenantId, [person.id]);
      let exception = false;
      if (shift && (await this.onLeave(tx, tenantId, person.id, day))) {
        if (!dto.governedException) {
          clash(
            'ROSTER_ON_LEAVE',
            `${fullName(person)} is on approved leave on ${day}. A governed exception is needed to roster them.`,
          );
        }
        if (!this.canException(user)) {
          forbid(
            'ROSTER_EXCEPTION_FORBIDDEN',
            'You do not have the permission to override approved leave.',
          );
        }
        exception = true;
      }
      if (shift) {
        const window = shiftWindow(day, shift);
        if (window) {
          const hit = await this.overlapAgainst(
            tx,
            tenantId,
            person.id,
            new Map([[day, window]]),
          );
          if (hit) {
            clash(
              'ROSTER_SHIFT_OVERLAP',
              `${shift.code} on ${day} overlaps the shift on ${hit.against}.`,
            );
          }
        }
      }
      const existing = await tx.rosterEntry.findFirst({
        where: {
          tenantId,
          employeeId: person.id,
          forDate: dateOnlyToDate(day),
        },
      });
      const entry = await tx.rosterEntry.upsert({
        where: {
          tenantId_employeeId_forDate: {
            tenantId,
            employeeId: person.id,
            forDate: dateOnlyToDate(day),
          },
        },
        create: {
          tenantId,
          employeeId: person.id,
          forDate: dateOnlyToDate(day),
          shiftTemplateId: shift?.id ?? null,
          isOff: off,
          source: 'MANUAL',
          createdById: user.userId,
        },
        update: {
          shiftTemplateId: shift?.id ?? null,
          isOff: off,
          source: 'MANUAL',
        },
      });
      await this.audit.log(
        {
          tenantId,
          actorUserId: user.userId,
          action: AUDIT.ENTRY_ASSIGNED,
          entityType: 'RosterEntry',
          entityId: entry.id,
          beforeSnapshot: existing ? this.snapshot(existing) : null,
          afterSnapshot: this.snapshot(entry),
        },
        tx,
      );
      if (exception) {
        await this.audit.log(
          {
            tenantId,
            actorUserId: user.userId,
            action: AUDIT.GOVERNED_EXCEPTION,
            entityType: 'RosterEntry',
            entityId: entry.id,
            afterSnapshot: {
              employeeId: person.id,
              forDate: day,
              shiftCode: shift?.code ?? null,
              reason,
              overrides: 'APPROVED_LEAVE',
            },
          },
          tx,
        );
      }
      return this.snapshot(entry);
    });
  }

  async clearEntry(user: AuthenticatedUser, query: DeleteRosterEntryDto) {
    const tenantId = user.tenantId;
    const day = this.date(query.forDate, 'The date');
    const person = await this.reachable(
      user,
      query.employeeId,
      SecurityPrivilege.WRITE,
    );
    if (!person) throw new NotFoundException('Employee was not found.');
    return this.prisma.$transaction(async (tx) => {
      await this.lockPeople(tx, tenantId, [person.id]);
      const existing = await tx.rosterEntry.findFirst({
        where: {
          tenantId,
          employeeId: person.id,
          forDate: dateOnlyToDate(day),
        },
      });
      if (!existing) {
        throw new NotFoundException('There is no roster entry on that day.');
      }
      // Going back to the pattern must not itself create an overlap.
      const { schedules } = await this.facts(
        tx,
        tenantId,
        [person.id],
        day,
        day,
      );
      const view = schedules.get(person.id)?.scheduleOn(day) ?? null;
      const pattern = describeDay(
        view ? { ...view, rosterDay: undefined } : null,
        day,
      );
      if (pattern.window) {
        const hit = await this.overlapAgainst(
          tx,
          tenantId,
          person.id,
          new Map([[day, pattern.window]]),
        );
        if (hit) {
          clash(
            'ROSTER_SHIFT_OVERLAP',
            `Returning ${day} to the schedule would overlap the shift on ${hit.against}.`,
          );
        }
      }
      await tx.rosterEntry.deleteMany({ where: { id: existing.id, tenantId } });
      await this.audit.log(
        {
          tenantId,
          actorUserId: user.userId,
          action: AUDIT.ENTRY_CLEARED,
          entityType: 'RosterEntry',
          entityId: existing.id,
          beforeSnapshot: this.snapshot(existing),
          afterSnapshot: null,
        },
        tx,
      );
      return { cleared: true, employeeId: person.id, forDate: day };
    });
  }

  private snapshot(e: {
    id: string;
    employeeId: string;
    forDate: Date;
    shiftTemplateId: string | null;
    isOff: boolean;
    source: string;
  }) {
    return {
      id: e.id,
      employeeId: e.employeeId,
      forDate: e.forDate.toISOString().slice(0, 10),
      shiftTemplateId: e.shiftTemplateId,
      isOff: e.isOff,
      source: e.source,
    };
  }

  // ------------------------------------------------------------- open shifts

  /** Teams the caller can see open shifts of: those of anyone in their READ reach. */
  private async visibleTeams(user: AuthenticatedUser) {
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    if (scope === null) return [];
    if (isTenantWide(scope)) return null;
    const rows = await this.prisma.employee.findMany({
      where: { AND: [{ tenantId: user.tenantId, isDeleted: false }, scope] },
      select: { teamId: true },
      distinct: ['teamId'],
      take: 500,
    });
    return rows.flatMap((r) => (r.teamId ? [r.teamId] : []));
  }

  private async mayManageTeam(user: AuthenticatedUser, teamId: string | null) {
    const scope = employeeScopeWhere(user, SecurityPrivilege.WRITE);
    if (scope === null) return false;
    if (isTenantWide(scope)) return true;
    // A shift for no team is open to the whole tenant, so it takes organisation-wide
    // reach (HR holds ORGANIZATION, not TENANT): a manager's reach stops at a team.
    if (!teamId) {
      return (
        resolveEffectiveAccessLevel(
          user,
          ENTITY_KEYS.EMPLOYEES,
          SecurityPrivilege.WRITE,
        ) === SecurityAccessLevel.ORGANIZATION
      );
    }
    const count = await this.prisma.employee.count({
      where: {
        AND: [{ tenantId: user.tenantId, teamId, isDeleted: false }, scope],
      },
    });
    return count > 0;
  }

  async createOpenShift(user: AuthenticatedUser, dto: CreateOpenShiftDto) {
    const tenantId = user.tenantId;
    const day = this.date(dto.forDate, 'The date');
    await this.shiftTemplate(this.prisma, tenantId, dto.shiftTemplateId);
    if (dto.teamId) {
      const team = await this.prisma.team.findFirst({
        where: { id: dto.teamId, tenantId, isActive: true },
        select: { id: true },
      });
      if (!team) throw new NotFoundException('Team was not found.');
    }
    if (!(await this.mayManageTeam(user, dto.teamId ?? null))) {
      forbid(
        'ROSTER_OPEN_SHIFT_OUT_OF_REACH',
        'You can only open shifts for a team you manage.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.openShift.create({
        data: {
          tenantId,
          forDate: dateOnlyToDate(day),
          shiftTemplateId: dto.shiftTemplateId,
          teamId: dto.teamId ?? null,
          createdById: user.userId,
        },
      });
      await this.audit.log(
        {
          tenantId,
          actorUserId: user.userId,
          action: AUDIT.OPEN_SHIFT_CREATED,
          entityType: 'OpenShift',
          entityId: row.id,
          afterSnapshot: this.openShiftSnapshot(row),
        },
        tx,
      );
      return (await this.presentOpenShifts(tenantId, [row]))[0];
    });
  }

  private openShiftSnapshot(r: {
    id: string;
    forDate: Date;
    shiftTemplateId: string;
    teamId: string | null;
    status: string;
    claimedByEmployeeId: string | null;
  }) {
    return {
      id: r.id,
      forDate: r.forDate.toISOString().slice(0, 10),
      shiftTemplateId: r.shiftTemplateId,
      teamId: r.teamId,
      status: r.status,
      claimedByEmployeeId: r.claimedByEmployeeId,
    };
  }

  private async presentOpenShifts(
    tenantId: string,
    rows: Array<{
      id: string;
      forDate: Date;
      shiftTemplateId: string;
      teamId: string | null;
      status: string;
      claimedByEmployeeId: string | null;
      claimedAt: Date | null;
    }>,
  ) {
    const shiftIds = [...new Set(rows.map((r) => r.shiftTemplateId))];
    const teamIds = [
      ...new Set(rows.flatMap((r) => (r.teamId ? [r.teamId] : []))),
    ];
    const [shifts, teams, names] = await Promise.all([
      this.prisma.shiftTemplate.findMany({
        where: { tenantId, id: { in: shiftIds } },
        select: SHIFT_SELECT,
      }),
      this.prisma.team.findMany({
        where: { tenantId, id: { in: teamIds } },
        select: { id: true, name: true },
      }),
      this.names(
        tenantId,
        rows.flatMap((r) =>
          r.claimedByEmployeeId ? [r.claimedByEmployeeId] : [],
        ),
      ),
    ]);
    const shiftById = new Map(shifts.map((s) => [s.id, s]));
    const teamName = new Map(teams.map((t) => [t.id, t.name]));
    return rows.map((r) => {
      const s = shiftById.get(r.shiftTemplateId);
      return {
        id: r.id,
        forDate: r.forDate.toISOString().slice(0, 10),
        status: r.status,
        shiftTemplateId: r.shiftTemplateId,
        shiftCode: s?.code ?? null,
        shiftName: s?.name ?? null,
        startTime: s?.startTime ?? null,
        endTime: s?.endTime ?? null,
        timezone: s?.timezone ?? null,
        minutes: s ? shiftMinutes(s) : 0,
        teamId: r.teamId,
        teamName: r.teamId ? (teamName.get(r.teamId) ?? null) : null,
        claimedByEmployeeId: r.claimedByEmployeeId,
        claimedByName: r.claimedByEmployeeId
          ? (names.get(r.claimedByEmployeeId)?.fullName ?? null)
          : null,
        claimedAt: r.claimedAt ? r.claimedAt.toISOString() : null,
      };
    });
  }

  async listOpenShifts(user: AuthenticatedUser, query: ListOpenShiftsDto) {
    const tenantId = user.tenantId;
    const teams = await this.visibleTeams(user);
    const where: Prisma.OpenShiftWhereInput = {
      tenantId,
      status: query.status ?? 'OPEN',
      ...(query.teamId ? { teamId: query.teamId } : {}),
      ...(query.from || query.to
        ? {
            forDate: {
              ...(query.from ? { gte: dateOnlyToDate(query.from) } : {}),
              ...(query.to ? { lte: dateOnlyToDate(query.to) } : {}),
            },
          }
        : {}),
      // A shift for no team is open to everyone; one for a team, to its people.
      ...(teams === null
        ? {}
        : { OR: [{ teamId: null }, { teamId: { in: teams } }] }),
    };
    const rows = await this.prisma.openShift.findMany({
      where,
      orderBy: [{ forDate: 'asc' }, { createdAt: 'asc' }],
      take: 200,
    });
    return { items: await this.presentOpenShifts(tenantId, rows) };
  }

  async claimOpenShift(user: AuthenticatedUser, id: string) {
    const tenantId = user.tenantId;
    const own = await this.requireOwn(user);
    const open = await this.prisma.openShift.findFirst({
      where: { id, tenantId },
    });
    if (!open) throw new NotFoundException('Open shift was not found.');
    if (open.teamId && open.teamId !== own.teamId) {
      forbid(
        'ROSTER_OPEN_SHIFT_NOT_IN_TEAM',
        'This open shift is for another team.',
      );
    }
    const day = open.forDate.toISOString().slice(0, 10);

    return this.prisma.$transaction(async (tx) => {
      await this.lockPeople(tx, tenantId, [own.id]);
      // The status in the filter is the whole race: of any number of simultaneous
      // claims exactly one changes the row, and the rest change nothing and say so.
      const won = await tx.openShift.updateMany({
        where: { id, tenantId, status: 'OPEN' },
        data: {
          status: 'CLAIMED',
          claimedByEmployeeId: own.id,
          claimedAt: new Date(),
        },
      });
      if (won.count !== 1) {
        clash(
          'ROSTER_OPEN_SHIFT_TAKEN',
          'This open shift has already been claimed or withdrawn.',
        );
      }
      const shift = await this.shiftTemplate(
        tx,
        tenantId,
        open.shiftTemplateId,
      );
      if (await this.onLeave(tx, tenantId, own.id, day)) {
        clash('ROSTER_ON_LEAVE', `You are on approved leave on ${day}.`);
      }
      const { schedules } = await this.facts(tx, tenantId, [own.id], day, day);
      const already = describeDay(
        schedules.get(own.id)?.scheduleOn(day) ?? null,
        day,
      );
      if (already.working) {
        clash('ROSTER_DAY_BUSY', `You already work a shift on ${day}.`);
      }
      const window = shiftWindow(day, shift);
      if (window) {
        const hit = await this.overlapAgainst(
          tx,
          tenantId,
          own.id,
          new Map([[day, window]]),
        );
        if (hit) {
          clash(
            'ROSTER_SHIFT_OVERLAP',
            `${shift.code} on ${day} overlaps your shift on ${hit.against}.`,
          );
        }
      }
      const existing = await tx.rosterEntry.findFirst({
        where: { tenantId, employeeId: own.id, forDate: open.forDate },
      });
      const entry = await tx.rosterEntry.upsert({
        where: {
          tenantId_employeeId_forDate: {
            tenantId,
            employeeId: own.id,
            forDate: open.forDate,
          },
        },
        create: {
          tenantId,
          employeeId: own.id,
          forDate: open.forDate,
          shiftTemplateId: shift.id,
          isOff: false,
          source: 'OPEN_SHIFT',
          createdById: user.userId,
        },
        update: {
          shiftTemplateId: shift.id,
          isOff: false,
          source: 'OPEN_SHIFT',
        },
      });
      const after = await tx.openShift.findFirstOrThrow({
        where: { id, tenantId },
      });
      await this.audit.log(
        {
          tenantId,
          actorUserId: user.userId,
          action: AUDIT.OPEN_SHIFT_CLAIMED,
          entityType: 'OpenShift',
          entityId: id,
          beforeSnapshot: this.openShiftSnapshot(open),
          afterSnapshot: {
            ...this.openShiftSnapshot(after),
            rosterEntry: this.snapshot(entry),
            previousEntry: existing ? this.snapshot(existing) : null,
          },
        },
        tx,
      );
      return (await this.presentOpenShifts(tenantId, [after]))[0];
    });
  }

  async cancelOpenShift(user: AuthenticatedUser, id: string) {
    const tenantId = user.tenantId;
    const open = await this.prisma.openShift.findFirst({
      where: { id, tenantId },
    });
    if (!open || !(await this.mayManageTeam(user, open.teamId))) {
      throw new NotFoundException('Open shift was not found.');
    }
    return this.prisma.$transaction(async (tx) => {
      const changed = await tx.openShift.updateMany({
        where: { id, tenantId, status: 'OPEN' },
        data: { status: 'CANCELLED' },
      });
      if (changed.count !== 1) {
        clash(
          'ROSTER_OPEN_SHIFT_NOT_OPEN',
          'Only an open shift can be withdrawn.',
        );
      }
      const after = await tx.openShift.findFirstOrThrow({
        where: { id, tenantId },
      });
      await this.audit.log(
        {
          tenantId,
          actorUserId: user.userId,
          action: AUDIT.OPEN_SHIFT_CANCELLED,
          entityType: 'OpenShift',
          entityId: id,
          beforeSnapshot: this.openShiftSnapshot(open),
          afterSnapshot: this.openShiftSnapshot(after),
        },
        tx,
      );
      return (await this.presentOpenShifts(tenantId, [after]))[0];
    });
  }

  // ------------------------------------------------------------------- swaps

  /** Who a swap may be proposed to: id, name and code only, never the caller. */
  async swapCandidates(user: AuthenticatedUser, query: SwapCandidatesDto) {
    const own = await this.ownEmployee(user);
    const search = query.search?.trim();
    const rows = await this.prisma.employee.findMany({
      where: {
        tenantId: user.tenantId,
        isDeleted: false,
        employmentStatus: { notIn: [...INACTIVE] },
        ...(own ? { id: { not: own.id } } : {}),
        ...(search
          ? {
              OR: [
                { firstName: { contains: search, mode: 'insensitive' } },
                { lastName: { contains: search, mode: 'insensitive' } },
                { employeeCode: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      select: { id: true, firstName: true, lastName: true, employeeCode: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }],
      take: 20,
    });
    return {
      items: rows.map((r) => ({
        id: r.id,
        fullName: fullName(r),
        employeeCode: r.employeeCode,
      })),
    };
  }

  /** The named shifts a counterpart works in a period: date and shift only. */
  async candidateShifts(
    user: AuthenticatedUser,
    employeeId: string,
    query: RosterPeriodDto,
  ) {
    const { from, to } = this.range(query);
    const own = await this.requireOwn(user);
    if (own.id === employeeId) {
      bad('ROSTER_SWAP_SELF', 'Choose a colleague, not yourself.');
    }
    const person = await this.activeEmployee(
      this.prisma,
      user.tenantId,
      employeeId,
    );
    if (!this.isActive(person.employmentStatus)) {
      throw new NotFoundException('Employee was not found.');
    }
    const { schedules, calendar } = await this.facts(
      this.prisma,
      user.tenantId,
      [person.id],
      from,
      to,
    );
    const items = daysBetween(from, to).flatMap((day) => {
      const eff = describeDay(
        schedules.get(person.id)?.scheduleOn(day) ?? null,
        day,
      );
      if (!eff.working || !eff.shiftId) return [];
      if (isDayOff(calendar, person.id, day).off) return [];
      return [
        {
          date: day,
          shiftId: eff.shiftId,
          shiftCode: eff.shiftCode,
          shiftName: eff.shiftName,
          minutes: eff.minutes,
        },
      ];
    });
    return { items };
  }

  private swapSnapshot(r: {
    id: string;
    requesterEmployeeId: string;
    counterpartEmployeeId: string;
    requesterDate: Date;
    counterpartDate: Date;
    status: string;
    decisionNote: string | null;
  }) {
    return {
      id: r.id,
      requesterEmployeeId: r.requesterEmployeeId,
      counterpartEmployeeId: r.counterpartEmployeeId,
      requesterDate: r.requesterDate.toISOString().slice(0, 10),
      counterpartDate: r.counterpartDate.toISOString().slice(0, 10),
      status: r.status,
      decisionNote: r.decisionNote,
    };
  }

  private async presentSwaps(
    tenantId: string,
    rows: Array<{
      id: string;
      requesterEmployeeId: string;
      counterpartEmployeeId: string;
      requesterDate: Date;
      counterpartDate: Date;
      status: string;
      reason: string | null;
      decidedAt: Date | null;
      decisionNote: string | null;
      createdAt: Date;
    }>,
  ) {
    const names = await this.names(
      tenantId,
      rows.flatMap((r) => [r.requesterEmployeeId, r.counterpartEmployeeId]),
    );
    return rows.map((r) => ({
      id: r.id,
      status: r.status,
      requesterEmployeeId: r.requesterEmployeeId,
      requesterName: names.get(r.requesterEmployeeId)?.fullName ?? null,
      counterpartEmployeeId: r.counterpartEmployeeId,
      counterpartName: names.get(r.counterpartEmployeeId)?.fullName ?? null,
      requesterDate: r.requesterDate.toISOString().slice(0, 10),
      counterpartDate: r.counterpartDate.toISOString().slice(0, 10),
      reason: r.reason,
      decisionNote: r.decisionNote,
      decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async createSwap(user: AuthenticatedUser, dto: CreateShiftSwapDto) {
    const tenantId = user.tenantId;
    const own = await this.requireOwn(user);
    if (own.id === dto.counterpartEmployeeId) {
      bad('ROSTER_SWAP_SELF', 'You cannot swap a shift with yourself.');
    }
    const rd = this.date(dto.requesterDate, 'Your date');
    const cd = this.date(dto.counterpartDate, 'Their date');
    const gap = Math.abs(
      (dateOnlyToDate(rd).getTime() - dateOnlyToDate(cd).getTime()) /
        86_400_000,
    );
    if (gap > MAX_DAYS) {
      bad(
        'ROSTER_SWAP_DATES_TOO_FAR',
        `The two dates must be within ${MAX_DAYS} days of each other.`,
      );
    }
    const other = await this.activeEmployee(
      this.prisma,
      tenantId,
      dto.counterpartEmployeeId,
    );
    if (!this.isActive(other.employmentStatus)) {
      clash('ROSTER_EMPLOYEE_INACTIVE', 'That colleague is no longer active.');
    }
    const days = [rd, cd].sort();
    const { schedules } = await this.facts(
      this.prisma,
      tenantId,
      [own.id, other.id],
      days[0],
      days[1],
    );
    const mine = describeDay(schedules.get(own.id)?.scheduleOn(rd) ?? null, rd);
    const theirs = describeDay(
      schedules.get(other.id)?.scheduleOn(cd) ?? null,
      cd,
    );
    if (!mine.working || !mine.shiftId) {
      clash(
        'ROSTER_SWAP_NO_SHIFT',
        `You have no named shift on ${rd} to swap.`,
      );
    }
    if (!theirs.working || !theirs.shiftId) {
      clash(
        'ROSTER_SWAP_NO_SHIFT',
        `${fullName(other)} has no named shift on ${cd} to swap.`,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const row = await tx.shiftSwapRequest.create({
        data: {
          tenantId,
          requesterEmployeeId: own.id,
          counterpartEmployeeId: other.id,
          requesterDate: dateOnlyToDate(rd),
          counterpartDate: dateOnlyToDate(cd),
          reason: dto.reason?.trim() || null,
        },
      });
      await this.audit.log(
        {
          tenantId,
          actorUserId: user.userId,
          action: AUDIT.SWAP_REQUESTED,
          entityType: 'ShiftSwapRequest',
          entityId: row.id,
          afterSnapshot: {
            ...this.swapSnapshot(row),
            requesterShift: mine.shiftCode,
            counterpartShift: theirs.shiftCode,
          },
        },
        tx,
      );
      return (await this.presentSwaps(tenantId, [row]))[0];
    });
  }

  async listSwaps(user: AuthenticatedUser, query: ListShiftSwapsDto) {
    const tenantId = user.tenantId;
    const own = await this.ownEmployee(user);
    const view = query.view ?? 'mine';
    const conditions: Prisma.ShiftSwapRequestWhereInput[] = [{ tenantId }];
    if (view === 'mine') {
      if (!own) return { items: [] };
      conditions.push({ requesterEmployeeId: own.id });
    } else if (view === 'incoming') {
      if (!own) return { items: [] };
      conditions.push({ counterpartEmployeeId: own.id });
    } else {
      const scope = this.canManage(user)
        ? employeeScopeWhere(user, SecurityPrivilege.WRITE)
        : null;
      if (scope === null) return { items: [] };
      conditions.push({ status: 'PENDING_APPROVAL' });
      // A party never decides their own swap.
      if (own) {
        conditions.push({
          requesterEmployeeId: { not: own.id },
          counterpartEmployeeId: { not: own.id },
        });
      }
      // Both people inside the approver's write reach.
      if (!isTenantWide(scope)) {
        const reach = await this.prisma.employee.findMany({
          where: { AND: [{ tenantId, isDeleted: false }, scope] },
          select: { id: true },
          take: 5000,
        });
        const ids = reach.map((r) => r.id);
        conditions.push({
          requesterEmployeeId: { in: ids },
          counterpartEmployeeId: { in: ids },
        });
      }
    }
    if (query.status) conditions.push({ status: query.status });
    if (query.openOnly) {
      conditions.push({
        status: { in: ['PENDING_COUNTERPART', 'PENDING_APPROVAL'] },
      });
    }
    const rows = await this.prisma.shiftSwapRequest.findMany({
      where: { AND: conditions },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: 100,
    });
    return { items: await this.presentSwaps(tenantId, rows) };
  }

  async respondToSwap(
    user: AuthenticatedUser,
    id: string,
    dto: RespondShiftSwapDto,
  ) {
    const tenantId = user.tenantId;
    const own = await this.requireOwn(user);
    const row = await this.prisma.shiftSwapRequest.findFirst({
      where: { id, tenantId },
    });
    if (!row) throw new NotFoundException('Swap request was not found.');
    if (row.counterpartEmployeeId !== own.id) {
      forbid(
        'ROSTER_SWAP_NOT_COUNTERPART',
        'Only the person this swap was proposed to can answer it.',
      );
    }
    const accept = dto.response === 'accept';
    return this.prisma.$transaction(async (tx) => {
      const changed = await tx.shiftSwapRequest.updateMany({
        where: {
          id,
          tenantId,
          status: 'PENDING_COUNTERPART',
          counterpartEmployeeId: own.id,
        },
        data: accept
          ? { status: 'PENDING_APPROVAL' }
          : {
              status: 'REJECTED',
              decidedById: user.userId,
              decidedAt: new Date(),
              decisionNote: 'Declined by the colleague.',
            },
      });
      if (changed.count !== 1) {
        clash(
          'ROSTER_SWAP_NOT_PENDING',
          'This swap is no longer waiting for your answer.',
        );
      }
      const after = await tx.shiftSwapRequest.findFirstOrThrow({
        where: { id, tenantId },
      });
      await this.audit.log(
        {
          tenantId,
          actorUserId: user.userId,
          action: accept ? AUDIT.SWAP_ACCEPTED : AUDIT.SWAP_DECLINED,
          entityType: 'ShiftSwapRequest',
          entityId: id,
          beforeSnapshot: this.swapSnapshot(row),
          afterSnapshot: this.swapSnapshot(after),
        },
        tx,
      );
      return (await this.presentSwaps(tenantId, [after]))[0];
    });
  }

  async cancelSwap(user: AuthenticatedUser, id: string) {
    const tenantId = user.tenantId;
    const own = await this.requireOwn(user);
    const row = await this.prisma.shiftSwapRequest.findFirst({
      where: { id, tenantId },
    });
    if (!row) throw new NotFoundException('Swap request was not found.');
    if (row.requesterEmployeeId !== own.id) {
      forbid(
        'ROSTER_SWAP_NOT_REQUESTER',
        'Only the person who asked for a swap can cancel it.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const changed = await tx.shiftSwapRequest.updateMany({
        where: {
          id,
          tenantId,
          requesterEmployeeId: own.id,
          status: { in: ['PENDING_COUNTERPART', 'PENDING_APPROVAL'] },
        },
        data: { status: 'CANCELLED', decidedAt: new Date() },
      });
      if (changed.count !== 1) {
        clash('ROSTER_SWAP_NOT_PENDING', 'This swap has already been settled.');
      }
      const after = await tx.shiftSwapRequest.findFirstOrThrow({
        where: { id, tenantId },
      });
      await this.audit.log(
        {
          tenantId,
          actorUserId: user.userId,
          action: AUDIT.SWAP_CANCELLED,
          entityType: 'ShiftSwapRequest',
          entityId: id,
          beforeSnapshot: this.swapSnapshot(row),
          afterSnapshot: this.swapSnapshot(after),
        },
        tx,
      );
      return (await this.presentSwaps(tenantId, [after]))[0];
    });
  }

  async decideSwap(
    user: AuthenticatedUser,
    id: string,
    dto: DecideShiftSwapDto,
  ) {
    const tenantId = user.tenantId;
    const row = await this.prisma.shiftSwapRequest.findFirst({
      where: { id, tenantId },
    });
    if (!row) throw new NotFoundException('Swap request was not found.');
    // Write reach over BOTH people, or the request is not theirs to see.
    const [a, b] = await Promise.all([
      this.reachable(user, row.requesterEmployeeId, SecurityPrivilege.WRITE),
      this.reachable(user, row.counterpartEmployeeId, SecurityPrivilege.WRITE),
    ]);
    if (!a || !b) throw new NotFoundException('Swap request was not found.');
    const own = await this.ownEmployee(user);
    if (
      own &&
      (own.id === row.requesterEmployeeId ||
        own.id === row.counterpartEmployeeId)
    ) {
      forbid(
        'ROSTER_SWAP_PARTY_CANNOT_DECIDE',
        'You cannot decide a swap you are part of.',
      );
    }
    const note = dto.note?.trim() || null;

    if (dto.decision === 'reject') {
      return this.prisma.$transaction(async (tx) => {
        const changed = await tx.shiftSwapRequest.updateMany({
          where: { id, tenantId, status: 'PENDING_APPROVAL' },
          data: {
            status: 'REJECTED',
            decidedById: user.userId,
            decidedAt: new Date(),
            decisionNote: note,
          },
        });
        if (changed.count !== 1) {
          clash(
            'ROSTER_SWAP_NOT_PENDING',
            'This swap is not waiting for a decision.',
          );
        }
        const after = await tx.shiftSwapRequest.findFirstOrThrow({
          where: { id, tenantId },
        });
        await this.audit.log(
          {
            tenantId,
            actorUserId: user.userId,
            action: AUDIT.SWAP_REJECTED,
            entityType: 'ShiftSwapRequest',
            entityId: id,
            beforeSnapshot: this.swapSnapshot(row),
            afterSnapshot: this.swapSnapshot(after),
          },
          tx,
        );
        return (await this.presentSwaps(tenantId, [after]))[0];
      });
    }

    // Approve. Everything below is one transaction; when the world no longer allows
    // the swap the transaction still commits - with the request REJECTED and the
    // reason on it, and not one roster row touched - and the caller is then told.
    const outcome: { problem: Problem | null } = { problem: null };
    const result = await this.prisma.$transaction(async (tx) => {
      await this.lockPeople(tx, tenantId, [
        row.requesterEmployeeId,
        row.counterpartEmployeeId,
      ]);
      const claimed = await tx.shiftSwapRequest.updateMany({
        where: { id, tenantId, status: 'PENDING_APPROVAL' },
        data: {
          status: 'APPROVED',
          decidedById: user.userId,
          decidedAt: new Date(),
          decisionNote: note,
        },
      });
      if (claimed.count !== 1) {
        clash(
          'ROSTER_SWAP_NOT_PENDING',
          'This swap is not waiting for a decision.',
        );
      }
      const problem = await this.revalidateFor(tx, tenantId, row);
      if (problem.error) {
        outcome.problem = problem.error;
        await tx.shiftSwapRequest.updateMany({
          where: { id, tenantId, status: 'APPROVED' },
          data: {
            status: 'REJECTED',
            decisionNote: problem.error.message,
          },
        });
        const rejected = await tx.shiftSwapRequest.findFirstOrThrow({
          where: { id, tenantId },
        });
        await this.audit.log(
          {
            tenantId,
            actorUserId: user.userId,
            action: AUDIT.SWAP_INVALIDATED,
            entityType: 'ShiftSwapRequest',
            entityId: id,
            beforeSnapshot: this.swapSnapshot(row),
            afterSnapshot: {
              ...this.swapSnapshot(rejected),
              reasonCode: problem.error.code,
            },
          },
          tx,
        );
        return rejected;
      }
      const written: unknown[] = [];
      for (const w of problem.writes) {
        const before = await tx.rosterEntry.findFirst({
          where: {
            tenantId,
            employeeId: w.employeeId,
            forDate: dateOnlyToDate(w.day),
          },
        });
        const entry = await tx.rosterEntry.upsert({
          where: {
            tenantId_employeeId_forDate: {
              tenantId,
              employeeId: w.employeeId,
              forDate: dateOnlyToDate(w.day),
            },
          },
          create: {
            tenantId,
            employeeId: w.employeeId,
            forDate: dateOnlyToDate(w.day),
            shiftTemplateId: w.shiftTemplateId,
            isOff: w.shiftTemplateId === null,
            source: 'SWAP',
            createdById: user.userId,
          },
          update: {
            shiftTemplateId: w.shiftTemplateId,
            isOff: w.shiftTemplateId === null,
            source: 'SWAP',
          },
        });
        written.push({
          before: before ? this.snapshot(before) : null,
          after: this.snapshot(entry),
        });
      }
      const after = await tx.shiftSwapRequest.findFirstOrThrow({
        where: { id, tenantId },
      });
      await this.audit.log(
        {
          tenantId,
          actorUserId: user.userId,
          action: AUDIT.SWAP_APPROVED,
          entityType: 'ShiftSwapRequest',
          entityId: id,
          beforeSnapshot: this.swapSnapshot(row),
          afterSnapshot: {
            ...this.swapSnapshot(after),
            rosterEntries: written,
          },
        },
        tx,
      );
      return after;
    });
    if (outcome.problem) clash(outcome.problem.code, outcome.problem.message);
    return (await this.presentSwaps(tenantId, [result]))[0];
  }

  /**
   * Is this swap still possible, given the roster, leave and people as they are NOW?
   * It returns what to write or why not, and writes nothing itself. The shifts
   * exchanged are read from the roster at this moment, not remembered from the request.
   */
  private async revalidateFor(
    tx: Tx,
    tenantId: string,
    row: {
      requesterEmployeeId: string;
      counterpartEmployeeId: string;
      requesterDate: Date;
      counterpartDate: Date;
    },
  ): Promise<SwapPlan> {
    const fail = (code: string, message: string): SwapPlan => ({
      error: { code, message },
      writes: [],
    });
    const rd = row.requesterDate.toISOString().slice(0, 10);
    const cd = row.counterpartDate.toISOString().slice(0, 10);
    const [req, cnt] = await Promise.all([
      tx.employee.findFirst({
        where: { id: row.requesterEmployeeId, tenantId, isDeleted: false },
        select: { employmentStatus: true, firstName: true, lastName: true },
      }),
      tx.employee.findFirst({
        where: { id: row.counterpartEmployeeId, tenantId, isDeleted: false },
        select: { employmentStatus: true, firstName: true, lastName: true },
      }),
    ]);
    if (
      !req ||
      !cnt ||
      !this.isActive(req.employmentStatus) ||
      !this.isActive(cnt.employmentStatus)
    ) {
      return fail(
        'ROSTER_EMPLOYEE_INACTIVE',
        'Someone in this swap is no longer active.',
      );
    }
    const days = [rd, cd].sort();
    const { schedules, calendar } = await this.facts(
      tx,
      tenantId,
      [row.requesterEmployeeId, row.counterpartEmployeeId],
      addDays(days[0], -1),
      addDays(days[1], 1),
    );
    const eff = (employeeId: string, day: string) =>
      describeDay(schedules.get(employeeId)?.scheduleOn(day) ?? null, day);
    const mine = eff(row.requesterEmployeeId, rd);
    const theirs = eff(row.counterpartEmployeeId, cd);
    if (!mine.working || !mine.shiftId) {
      return fail(
        'ROSTER_SWAP_NO_SHIFT',
        `${fullName(req)} no longer has a shift on ${rd} to swap.`,
      );
    }
    if (!theirs.working || !theirs.shiftId) {
      return fail(
        'ROSTER_SWAP_NO_SHIFT',
        `${fullName(cnt)} no longer has a shift on ${cd} to swap.`,
      );
    }
    // Where each shift is going: the requester takes the counterpart's shift on the
    // counterpart's date and the counterpart takes the requester's on theirs.
    const reqGetsDay = cd;
    const cntGetsDay = rd;
    if (
      isDayOff(calendar, row.requesterEmployeeId, reqGetsDay).reason === 'LEAVE'
    ) {
      return fail(
        'ROSTER_ON_LEAVE',
        `${fullName(req)} is on approved leave on ${reqGetsDay}.`,
      );
    }
    if (
      isDayOff(calendar, row.counterpartEmployeeId, cntGetsDay).reason ===
      'LEAVE'
    ) {
      return fail(
        'ROSTER_ON_LEAVE',
        `${fullName(cnt)} is on approved leave on ${cntGetsDay}.`,
      );
    }
    const sameDay = rd === cd;
    if (!sameDay) {
      if (eff(row.requesterEmployeeId, cd).working) {
        return fail(
          'ROSTER_DAY_BUSY',
          `${fullName(req)} already works on ${cd}.`,
        );
      }
      if (eff(row.counterpartEmployeeId, rd).working) {
        return fail(
          'ROSTER_DAY_BUSY',
          `${fullName(cnt)} already works on ${rd}.`,
        );
      }
    }
    const shifts = await tx.shiftTemplate.findMany({
      where: {
        tenantId,
        id: { in: [mine.shiftId, theirs.shiftId] },
        isActive: true,
        status: 'ACTIVE',
      },
      select: SHIFT_SELECT,
    });
    const byId = new Map(shifts.map((s) => [s.id, s]));
    const mineShift = byId.get(mine.shiftId);
    const theirShift = byId.get(theirs.shiftId);
    if (!mineShift || !theirShift) {
      return fail(
        'ROSTER_SWAP_NO_SHIFT',
        'One of the shifts being swapped is no longer in use.',
      );
    }
    const reqOverrides = new Map<string, ShiftWindow | null>();
    const cntOverrides = new Map<string, ShiftWindow | null>();
    if (!sameDay) {
      reqOverrides.set(rd, null);
      cntOverrides.set(cd, null);
    }
    reqOverrides.set(cd, shiftWindow(cd, theirShift));
    cntOverrides.set(rd, shiftWindow(rd, mineShift));
    for (const [employeeId, overrides, name] of [
      [row.requesterEmployeeId, reqOverrides, fullName(req)],
      [row.counterpartEmployeeId, cntOverrides, fullName(cnt)],
    ] as const) {
      const hit = await this.overlapAgainst(
        tx,
        tenantId,
        employeeId,
        overrides,
      );
      if (hit) {
        return fail(
          'ROSTER_SHIFT_OVERLAP',
          `After the swap ${name}'s shift on ${hit.day} would overlap the one on ${hit.against}.`,
        );
      }
    }
    const writes: SwapWrite[] = [
      {
        employeeId: row.requesterEmployeeId,
        day: cd,
        shiftTemplateId: theirShift.id,
      },
      {
        employeeId: row.counterpartEmployeeId,
        day: rd,
        shiftTemplateId: mineShift.id,
      },
      // Each leaves the day they gave up, unless both are on the same day and so
      // simply exchange what they work on it.
      ...(sameDay
        ? []
        : [
            {
              employeeId: row.requesterEmployeeId,
              day: rd,
              shiftTemplateId: null,
            },
            {
              employeeId: row.counterpartEmployeeId,
              day: cd,
              shiftTemplateId: null,
            },
          ]),
    ];
    return { error: null, writes };
  }
}
