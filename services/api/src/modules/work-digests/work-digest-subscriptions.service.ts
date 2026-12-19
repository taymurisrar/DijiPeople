import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  DigestAudience,
  DigestCadence,
  DigestChannel,
  Prisma,
  SecurityPrivilege,
} from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { employeeScopeWhere } from '../../common/security/employee-scope';
import { AuditService } from '../audit/audit.service';
import { isValidTimezone } from '../work-items/work-duty-schedule';
import { digestDue } from './digest-schedule';
import type {
  CreateDigestSubscriptionDto,
  ListDigestSubscriptionsDto,
  UpdateDigestSubscriptionDto,
} from './dto/work-digest.dto';
import {
  WorkDigestContentService,
  type SubscriptionNarrowing,
} from './work-digest-content.service';

/*
 * DP-MASTER WP-29.S1. A person's own digest subscriptions.
 *
 * A subscription belongs to its subscriber: only they create, edit or delete it,
 * and they may hold only audiences their own reach already allows (checked again
 * every time a digest is built). A manager or HR user with WRITE reach over the
 * subscriber may list and DISABLE it - to stop a stray subscription - but nothing
 * here, or anywhere, gives them the digest's content.
 */
export const MAX_SUBSCRIPTIONS_PER_USER = 20;

const AUDIT = {
  CREATED: 'WORK_DIGEST_SUBSCRIPTION_CREATED',
  UPDATED: 'WORK_DIGEST_SUBSCRIPTION_UPDATED',
  DELETED: 'WORK_DIGEST_SUBSCRIPTION_DELETED',
  DISABLED_BY_MANAGER: 'WORK_DIGEST_SUBSCRIPTION_DISABLED_BY_MANAGER',
} as const;

const SELECT = {
  id: true,
  userId: true,
  audience: true,
  cadence: true,
  channel: true,
  projectId: true,
  teamId: true,
  customerId: true,
  sendWeekdays: true,
  sendMinutes: true,
  timezone: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.DigestSubscriptionSelect;

type Row = Prisma.DigestSubscriptionGetPayload<{ select: typeof SELECT }>;

function problem(code: string, message: string): never {
  throw new BadRequestException({ code, message });
}

@Injectable()
export class WorkDigestSubscriptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly content: WorkDigestContentService,
  ) {}

  /** The narrowing each audience allows; anything else is refused, not ignored. */
  private normalise(dto: CreateDigestSubscriptionDto): SubscriptionNarrowing {
    const projectId = dto.projectId ?? null;
    const teamId = dto.teamId ?? null;
    const customerId = dto.customerId ?? null;
    const reject = (message: string): never =>
      problem('WORK_DIGEST_NARROWING_INVALID', message);
    switch (dto.audience) {
      case 'EXECUTIVE':
        if (projectId || teamId || customerId) {
          reject('The executive digest takes no narrowing.');
        }
        break;
      case 'MANAGER':
        if (projectId || customerId) {
          reject('The manager digest may be narrowed to a team only.');
        }
        break;
      case 'PROJECT':
        if (!projectId) {
          problem('WORK_DIGEST_PROJECT_REQUIRED', 'Choose a project.');
        }
        if (teamId || customerId) {
          reject('The project digest is narrowed to a project only.');
        }
        break;
      case 'CUSTOMER':
        if (!customerId) {
          problem('WORK_DIGEST_CUSTOMER_REQUIRED', 'Choose a customer.');
        }
        if (teamId) {
          reject('The customer report may be narrowed to a project only.');
        }
        break;
    }
    return { audience: dto.audience, projectId, teamId, customerId };
  }

  private checkSchedule(input: {
    timezone: string;
    sendMinutes: number;
    sendWeekdays: number[];
  }) {
    if (!isValidTimezone(input.timezone)) {
      problem('WORK_DIGEST_TIMEZONE_INVALID', 'Unknown timezone.');
    }
    if (
      new Set(input.sendWeekdays).size !== input.sendWeekdays.length ||
      input.sendWeekdays.some((d) => !Number.isInteger(d) || d < 1 || d > 7)
    ) {
      problem(
        'WORK_DIGEST_WEEKDAYS_INVALID',
        'Weekdays are distinct numbers from 1 to 7.',
      );
    }
    if (
      !Number.isInteger(input.sendMinutes) ||
      input.sendMinutes < 0 ||
      input.sendMinutes > 1439
    ) {
      problem('WORK_DIGEST_TIME_INVALID', 'The send time is not valid.');
    }
  }

  private async present(tenantId: string, rows: Row[]) {
    const ids = (pick: (r: Row) => string | null) => [
      ...new Set(rows.map(pick).filter((v): v is string => !!v)),
    ];
    const [projects, teams, customers, users] = await Promise.all([
      this.prisma.project.findMany({
        where: { tenantId, id: { in: ids((r) => r.projectId) } },
        select: { id: true, name: true },
      }),
      this.prisma.team.findMany({
        where: { tenantId, id: { in: ids((r) => r.teamId) } },
        select: { id: true, name: true },
      }),
      this.prisma.customer.findMany({
        where: { tenantId, id: { in: ids((r) => r.customerId) } },
        select: { id: true, name: true },
      }),
      this.prisma.user.findMany({
        where: { tenantId, id: { in: ids((r) => r.userId) } },
        select: { id: true, firstName: true, lastName: true },
      }),
    ]);
    const name = (list: Array<{ id: string; name: string }>) =>
      new Map(list.map((x) => [x.id, x.name]));
    const projectNames = name(projects);
    const teamNames = name(teams);
    const customerNames = name(customers);
    const userNames = new Map(
      users.map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim()]),
    );
    const now = new Date();
    return rows.map((r) => {
      let nextPeriodKey: string | null = null;
      try {
        nextPeriodKey = digestDue(
          {
            cadence: r.cadence,
            sendWeekdays: r.sendWeekdays,
            sendMinutes: r.sendMinutes,
            timezone: r.timezone,
          },
          now,
        ).period.periodKey;
      } catch {
        nextPeriodKey = null;
      }
      return {
        ...r,
        subscriberName: userNames.get(r.userId) ?? null,
        projectName: r.projectId
          ? (projectNames.get(r.projectId) ?? null)
          : null,
        teamName: r.teamId ? (teamNames.get(r.teamId) ?? null) : null,
        customerName: r.customerId
          ? (customerNames.get(r.customerId) ?? null)
          : null,
        currentPeriodKey: nextPeriodKey,
      };
    });
  }

  async list(user: AuthenticatedUser, query: ListDigestSubscriptionsDto) {
    const take = query.take ?? 50;
    const skip = query.skip ?? 0;
    if (query.scope === 'managed') {
      const where = await this.managedWhere(user);
      if (!where) return { items: [], total: 0 };
      const [rows, total] = await Promise.all([
        this.prisma.digestSubscription.findMany({
          where,
          select: SELECT,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          take,
          skip,
        }),
        this.prisma.digestSubscription.count({ where }),
      ]);
      return { items: await this.present(user.tenantId, rows), total };
    }
    const where: Prisma.DigestSubscriptionWhereInput = {
      tenantId: user.tenantId,
      userId: user.userId,
    };
    const [rows, total] = await Promise.all([
      this.prisma.digestSubscription.findMany({
        where,
        select: SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take,
        skip,
      }),
      this.prisma.digestSubscription.count({ where }),
    ]);
    return { items: await this.present(user.tenantId, rows), total };
  }

  /** Subscriptions of people (other than the caller) the caller may write for. */
  private async managedWhere(
    user: AuthenticatedUser,
  ): Promise<Prisma.DigestSubscriptionWhereInput | null> {
    const scope = employeeScopeWhere(user, SecurityPrivilege.WRITE);
    if (scope === null) return null;
    const people = await this.prisma.employee.findMany({
      where: { AND: [{ tenantId: user.tenantId }, scope] },
      select: { userId: true },
      take: 20_000,
    });
    const userIds = people
      .map((p) => p.userId)
      .filter((u): u is string => !!u && u !== user.userId);
    if (userIds.length === 0) return null;
    return { tenantId: user.tenantId, userId: { in: userIds } };
  }

  async create(user: AuthenticatedUser, dto: CreateDigestSubscriptionDto) {
    const narrowing = this.normalise(dto);
    const schedule = {
      timezone: dto.timezone ?? 'UTC',
      sendMinutes: dto.sendMinutes ?? 480,
      sendWeekdays: [...(dto.sendWeekdays ?? [])].sort(),
    };
    this.checkSchedule(schedule);
    await this.content.assertEntitled(user, narrowing);

    const created = await this.prisma.$transaction(async (tx) => {
      // The table's unique key cannot see two NULL narrowings as equal, so the
      // one-per-shape rule is held here, serialised per person.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`work-digest-subscription:${user.tenantId}:${user.userId}`}))`;
      const mine = await tx.digestSubscription.count({
        where: { tenantId: user.tenantId, userId: user.userId },
      });
      if (mine >= MAX_SUBSCRIPTIONS_PER_USER) {
        throw new ConflictException({
          code: 'WORK_DIGEST_SUBSCRIPTION_LIMIT',
          message: `A person may hold at most ${MAX_SUBSCRIPTIONS_PER_USER} digest subscriptions.`,
        });
      }
      const existing = await tx.digestSubscription.findFirst({
        where: {
          tenantId: user.tenantId,
          userId: user.userId,
          audience: dto.audience as DigestAudience,
          cadence: dto.cadence as DigestCadence,
          projectId: narrowing.projectId,
          teamId: narrowing.teamId,
          customerId: narrowing.customerId,
        },
        select: { id: true },
      });
      if (existing) this.exists();
      try {
        const row = await tx.digestSubscription.create({
          data: {
            tenantId: user.tenantId,
            userId: user.userId,
            audience: dto.audience as DigestAudience,
            cadence: dto.cadence as DigestCadence,
            channel: (dto.channel ?? 'IN_APP') as DigestChannel,
            projectId: narrowing.projectId,
            teamId: narrowing.teamId,
            customerId: narrowing.customerId,
            sendWeekdays: schedule.sendWeekdays,
            sendMinutes: schedule.sendMinutes,
            timezone: schedule.timezone,
            createdById: user.userId,
          },
          select: SELECT,
        });
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.CREATED,
            entityType: 'DigestSubscription',
            entityId: row.id,
            sourceModule: 'work-digests',
            afterSnapshot: row,
          },
          tx,
        );
        return row;
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          this.exists();
        }
        throw error;
      }
    });
    const [presented] = await this.present(user.tenantId, [created]);
    return presented;
  }

  private exists(): never {
    throw new ConflictException({
      code: 'WORK_DIGEST_SUBSCRIPTION_EXISTS',
      message: 'You already hold this subscription.',
    });
  }

  private async ownRow(user: AuthenticatedUser, id: string): Promise<Row> {
    const row = await this.prisma.digestSubscription.findFirst({
      where: { id, tenantId: user.tenantId, userId: user.userId },
      select: SELECT,
    });
    if (!row) {
      throw new NotFoundException({
        code: 'WORK_DIGEST_SUBSCRIPTION_NOT_FOUND',
        message: 'Subscription was not found.',
      });
    }
    return row;
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateDigestSubscriptionDto,
  ) {
    const before = await this.ownRow(user, id);
    const next = {
      cadence: dto.cadence ?? before.cadence,
      channel: dto.channel ?? before.channel,
      sendWeekdays:
        dto.sendWeekdays !== undefined
          ? [...dto.sendWeekdays].sort()
          : before.sendWeekdays,
      sendMinutes: dto.sendMinutes ?? before.sendMinutes,
      timezone: dto.timezone ?? before.timezone,
      isActive: dto.isActive ?? before.isActive,
    };
    this.checkSchedule(next);
    // Switching a subscription on again re-asks the audience question.
    if (next.isActive && !before.isActive) {
      await this.content.assertEntitled(user, before);
    }
    try {
      const after = await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`work-digest-subscription:${user.tenantId}:${user.userId}`}))`;
        if (next.cadence !== before.cadence) {
          const clash = await tx.digestSubscription.findFirst({
            where: {
              tenantId: user.tenantId,
              userId: user.userId,
              audience: before.audience,
              cadence: next.cadence,
              projectId: before.projectId,
              teamId: before.teamId,
              customerId: before.customerId,
              id: { not: id },
            },
            select: { id: true },
          });
          if (clash) this.exists();
        }
        const updated = await tx.digestSubscription.update({
          where: { id },
          data: next,
          select: SELECT,
        });
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.UPDATED,
            entityType: 'DigestSubscription',
            entityId: id,
            sourceModule: 'work-digests',
            beforeSnapshot: before,
            afterSnapshot: updated,
          },
          tx,
        );
        return updated;
      });
      const [presented] = await this.present(user.tenantId, [after]);
      return presented;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        this.exists();
      }
      throw error;
    }
  }

  async remove(user: AuthenticatedUser, id: string) {
    const before = await this.ownRow(user, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.digestSubscription.deleteMany({
        where: { id, tenantId: user.tenantId, userId: user.userId },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.DELETED,
          entityType: 'DigestSubscription',
          entityId: id,
          sourceModule: 'work-digests',
          beforeSnapshot: before,
        },
        tx,
      );
    });
    return { id, deleted: true };
  }

  /** A manager stops someone else's subscription. It never reveals what it would have sent. */
  async disableManaged(user: AuthenticatedUser, id: string) {
    const where = await this.managedWhere(user);
    if (!where) this.notFound();
    const before = await this.prisma.digestSubscription.findFirst({
      where: { AND: [where, { id }] },
      select: SELECT,
    });
    if (!before) this.notFound();
    if (before.userId === user.userId) {
      throw new ForbiddenException({
        code: 'WORK_DIGEST_OWN_SUBSCRIPTION',
        message: 'Manage your own subscription from your list.',
      });
    }
    const after = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.digestSubscription.update({
        where: { id },
        data: { isActive: false },
        select: SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.DISABLED_BY_MANAGER,
          entityType: 'DigestSubscription',
          entityId: id,
          sourceModule: 'work-digests',
          beforeSnapshot: before,
          afterSnapshot: updated,
        },
        tx,
      );
      return updated;
    });
    const [presented] = await this.present(user.tenantId, [after]);
    return presented;
  }

  private notFound(): never {
    throw new NotFoundException({
      code: 'WORK_DIGEST_SUBSCRIPTION_NOT_FOUND',
      message: 'Subscription was not found.',
    });
  }
}
