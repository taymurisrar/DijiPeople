import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  buildWiredWorkflowEvent,
  workflowTransitionId,
} from '../workflows/workflow-registry';
import {
  normalizeAudiences,
  scheduleProblem,
  visibleWhere,
  type AnnouncementCaller,
  type AudienceType,
} from './announcement-rules';
import type {
  CreateAnnouncementDto,
  ListFeedDto,
  ListManageDto,
  UpdateAnnouncementDto,
} from './announcement.dto';

/*
 * DP-MASTER WP-13.S2. Announcements with audience targeting and read receipts.
 *
 * HR (announcements.manage) writes, targets, schedules, publishes and archives. Everybody else reads
 * only what is addressed to them, resolved here on the server from the caller's own department, teams
 * and roles; an id the caller is not addressed by is not found, so there is nothing to probe. A read
 * receipt is the caller's own row and nothing else can write one. Aggregate read counts travel with the
 * manage list; the per-person receipt list is the manage right as well, which today is HR only.
 * Delivery is the notification catalogue, written durably in the publishing transaction (ADR-0035).
 */
export const ANNOUNCEMENTS_MANAGE_KEY = 'announcements.manage';

const AUDIT = {
  CREATED: 'ANNOUNCEMENT_CREATED',
  UPDATED: 'ANNOUNCEMENT_UPDATED',
  PUBLISHED: 'ANNOUNCEMENT_PUBLISHED',
  ARCHIVED: 'ANNOUNCEMENT_ARCHIVED',
  READ: 'ANNOUNCEMENT_READ',
} as const;

const RECIPIENT_CAP = 5000;
const fullName = (p: { firstName: string; lastName: string }) =>
  `${p.firstName} ${p.lastName}`.trim();

type AudienceRow = { type: AudienceType; targetId: string | null };

const SELECT = {
  id: true,
  title: true,
  body: true,
  status: true,
  pinned: true,
  publishAt: true,
  expiresAt: true,
  publishedAt: true,
  revision: true,
  createdById: true,
  createdAt: true,
  updatedAt: true,
  audiences: { select: { type: true, targetId: true } },
  _count: { select: { reads: true } },
} satisfies Prisma.AnnouncementSelect;
type Row = Prisma.AnnouncementGetPayload<{ select: typeof SELECT }>;

@Injectable()
export class AnnouncementsService {
  private readonly logger = new Logger(AnnouncementsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  private canManage(user: AuthenticatedUser) {
    return user.permissionKeys.includes(ANNOUNCEMENTS_MANAGE_KEY);
  }

  /** Who the caller is for targeting: department, teams and roles, all from the session's tenant. */
  private async callerOf(user: AuthenticatedUser): Promise<AnnouncementCaller> {
    const [employee, teams] = await Promise.all([
      this.prisma.employee.findFirst({
        where: {
          tenantId: user.tenantId,
          userId: user.userId,
          isDeleted: false,
        },
        select: { departmentId: true },
      }),
      this.prisma.teamMember.findMany({
        where: { tenantId: user.tenantId, userId: user.userId },
        select: { teamId: true },
      }),
    ]);
    return {
      departmentId: employee?.departmentId ?? null,
      teamIds: teams.map((t) => t.teamId),
      roleIds: user.roleIds ?? [],
    };
  }

  private async labels(tenantId: string, audiences: AudienceRow[]) {
    const ids = (type: AudienceType) =>
      audiences
        .filter((a) => a.type === type && a.targetId)
        .map((a) => a.targetId as string);
    const [departments, teams, roles] = await Promise.all([
      this.prisma.department.findMany({
        where: { tenantId, id: { in: ids('DEPARTMENT') } },
        select: { id: true, name: true },
      }),
      this.prisma.team.findMany({
        where: { tenantId, id: { in: ids('TEAM') } },
        select: { id: true, name: true },
      }),
      this.prisma.role.findMany({
        where: { tenantId, id: { in: ids('ROLE') } },
        select: { id: true, name: true },
      }),
    ]);
    const names = new Map<string, string>(
      [...departments, ...teams, ...roles].map((r) => [r.id, r.name]),
    );
    return audiences.map((a) => ({
      type: a.type,
      targetId: a.targetId,
      label:
        a.type === 'ALL'
          ? 'Everyone'
          : (names.get(a.targetId ?? '') ?? 'Removed target'),
    }));
  }

  private async authors(tenantId: string, ids: string[]) {
    const users = await this.prisma.user.findMany({
      where: { tenantId, id: { in: [...new Set(ids)] } },
      select: { id: true, firstName: true, lastName: true },
    });
    return new Map(users.map((u) => [u.id, fullName(u)]));
  }

  private async shape(
    user: AuthenticatedUser,
    rows: Row[],
    readIds?: Set<string>,
  ) {
    const authors = await this.authors(
      user.tenantId,
      rows.map((r) => r.createdById),
    );
    const manage = this.canManage(user);
    return Promise.all(
      rows.map(async (r) => ({
        id: r.id,
        title: r.title,
        body: r.body,
        status: r.status,
        pinned: r.pinned,
        publishAt: r.publishAt,
        expiresAt: r.expiresAt,
        publishedAt: r.publishedAt,
        revision: r.revision,
        authorName: authors.get(r.createdById) ?? null,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        read: readIds ? readIds.has(r.id) : undefined,
        ...(manage
          ? {
              audiences: await this.labels(user.tenantId, r.audiences),
              readCount: r._count.reads,
            }
          : {}),
      })),
    );
  }

  /** The caller's own notice board: addressed to them, in its window, pinned first. */
  async feed(user: AuthenticatedUser, q: ListFeedDto) {
    const caller = await this.callerOf(user);
    const rows = await this.prisma.announcement.findMany({
      where: visibleWhere(user.tenantId, caller, new Date()),
      select: SELECT,
      orderBy: [{ pinned: 'desc' }, { publishedAt: 'desc' }],
      take: q.limit ?? 50,
    });
    const reads = await this.prisma.announcementRead.findMany({
      where: {
        tenantId: user.tenantId,
        userId: user.userId,
        announcementId: { in: rows.map((r) => r.id) },
      },
      select: { announcementId: true },
    });
    const readIds = new Set(reads.map((r) => r.announcementId));
    const items = await this.shape(user, rows, readIds);
    return { items, unread: items.filter((i) => !i.read).length };
  }

  async manageList(user: AuthenticatedUser, q: ListManageDto) {
    const rows = await this.prisma.announcement.findMany({
      where: {
        tenantId: user.tenantId,
        ...(q.status ? { status: q.status } : {}),
      },
      select: SELECT,
      orderBy: [{ updatedAt: 'desc' }],
      take: 200,
    });
    return { items: await this.shape(user, rows) };
  }

  async get(user: AuthenticatedUser, id: string) {
    if (this.canManage(user)) {
      const row = await this.prisma.announcement.findFirst({
        where: { id, tenantId: user.tenantId },
        select: SELECT,
      });
      if (!row) throw this.notFound();
      return (await this.shape(user, [row]))[0];
    }
    const caller = await this.callerOf(user);
    const row = await this.prisma.announcement.findFirst({
      where: { id, ...visibleWhere(user.tenantId, caller, new Date()) },
      select: SELECT,
    });
    if (!row) throw this.notFound();
    const read = await this.prisma.announcementRead.findFirst({
      where: {
        tenantId: user.tenantId,
        announcementId: id,
        userId: user.userId,
      },
      select: { id: true },
    });
    return (await this.shape(user, [row], new Set(read ? [id] : [])))[0];
  }

  async audienceOptions(user: AuthenticatedUser) {
    const [departments, teams, roles] = await Promise.all([
      this.prisma.department.findMany({
        where: { tenantId: user.tenantId },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
        take: 500,
      }),
      this.prisma.team.findMany({
        where: { tenantId: user.tenantId, isActive: true },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
        take: 500,
      }),
      this.prisma.role.findMany({
        where: { tenantId: user.tenantId },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
        take: 200,
      }),
    ]);
    return { departments, teams, roles };
  }

  private notFound() {
    return new NotFoundException({
      code: 'ANNOUNCEMENT_NOT_FOUND',
      message: 'Announcement not found.',
    });
  }

  private parseDate(label: string | null | undefined) {
    return label ? new Date(label) : null;
  }

  private async checkTargets(tenantId: string, audiences: AudienceRow[]) {
    for (const a of audiences) {
      if (a.type !== 'ALL' && !a.targetId) {
        throw new BadRequestException({
          code: 'ANNOUNCEMENT_AUDIENCE_TARGET_INVALID',
          message: 'Pick which department, team or role this reaches.',
        });
      }
    }
    const ids = (t: AudienceType) =>
      audiences.filter((a) => a.type === t).map((a) => a.targetId as string);
    const [d, t, r] = await Promise.all([
      this.prisma.department.count({
        where: { tenantId, id: { in: ids('DEPARTMENT') } },
      }),
      this.prisma.team.count({ where: { tenantId, id: { in: ids('TEAM') } } }),
      this.prisma.role.count({ where: { tenantId, id: { in: ids('ROLE') } } }),
    ]);
    if (
      d !== ids('DEPARTMENT').length ||
      t !== ids('TEAM').length ||
      r !== ids('ROLE').length
    ) {
      throw new BadRequestException({
        code: 'ANNOUNCEMENT_AUDIENCE_TARGET_INVALID',
        message: 'A department, team or role in the audience does not exist.',
      });
    }
  }

  private checkSchedule(publishAt: Date | null, expiresAt: Date | null) {
    const problem = scheduleProblem(publishAt, expiresAt, new Date());
    if (problem) {
      throw new BadRequestException({
        code: 'ANNOUNCEMENT_SCHEDULE_INVALID',
        message: problem,
      });
    }
  }

  async create(user: AuthenticatedUser, dto: CreateAnnouncementDto) {
    const audiences = normalizeAudiences(dto.audiences);
    await this.checkTargets(user.tenantId, audiences);
    const publishAt = this.parseDate(dto.publishAt);
    const expiresAt = this.parseDate(dto.expiresAt);
    this.checkSchedule(publishAt, expiresAt);
    const id = await this.prisma.$transaction(async (tx) => {
      const row = await tx.announcement.create({
        data: {
          tenantId: user.tenantId,
          title: dto.title,
          body: dto.body,
          pinned: dto.pinned ?? false,
          publishAt,
          expiresAt,
          createdById: user.userId,
          audiences: {
            create: audiences.map((a) => ({ tenantId: user.tenantId, ...a })),
          },
        },
        select: { id: true },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.CREATED,
          entityType: 'Announcement',
          entityId: row.id,
          beforeSnapshot: null,
          afterSnapshot: { title: dto.title, audiences },
        },
        tx,
      );
      return row.id;
    });
    return this.get(user, id);
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateAnnouncementDto,
  ) {
    const existing = await this.prisma.announcement.findFirst({
      where: { id, tenantId: user.tenantId },
      select: SELECT,
    });
    if (!existing) throw this.notFound();
    if (existing.status === 'ARCHIVED') {
      throw new ConflictException({
        code: 'ANNOUNCEMENT_STATE_CONFLICT',
        message: 'An archived announcement cannot be changed.',
      });
    }
    const audiences = dto.audiences ? normalizeAudiences(dto.audiences) : null;
    if (audiences) await this.checkTargets(user.tenantId, audiences);
    const publishAt =
      dto.publishAt === undefined
        ? existing.publishAt
        : this.parseDate(dto.publishAt);
    const expiresAt =
      dto.expiresAt === undefined
        ? existing.expiresAt
        : this.parseDate(dto.expiresAt);
    if (dto.publishAt !== undefined || dto.expiresAt !== undefined) {
      this.checkSchedule(publishAt, expiresAt);
    }
    await this.prisma.$transaction(async (tx) => {
      if (audiences) {
        await tx.announcementAudience.deleteMany({
          where: { tenantId: user.tenantId, announcementId: id },
        });
        await tx.announcementAudience.createMany({
          data: audiences.map((a) => ({
            tenantId: user.tenantId,
            announcementId: id,
            ...a,
          })),
        });
      }
      await tx.announcement.update({
        where: { id },
        data: {
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(dto.body !== undefined ? { body: dto.body } : {}),
          ...(dto.pinned !== undefined ? { pinned: dto.pinned } : {}),
          ...(dto.publishAt !== undefined ? { publishAt } : {}),
          ...(dto.expiresAt !== undefined ? { expiresAt } : {}),
          revision: { increment: 1 },
          updatedById: user.userId,
        },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.UPDATED,
          entityType: 'Announcement',
          entityId: id,
          beforeSnapshot: {
            title: existing.title,
            pinned: existing.pinned,
            revision: existing.revision,
            audiences: existing.audiences,
          },
          afterSnapshot: {
            title: dto.title ?? existing.title,
            pinned: dto.pinned ?? existing.pinned,
            revision: existing.revision + 1,
            audiences: audiences ?? existing.audiences,
          },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  /** Everyone the audience reaches in this tenant who can sign in, as user ids. */
  async recipientsOf(tenantId: string, audiences: AudienceRow[]) {
    const targets = (type: AudienceType) =>
      audiences
        .filter((a) => a.type === type && a.targetId)
        .map((a) => a.targetId as string);
    const ids = new Set<string>();
    if (audiences.some((a) => a.type === 'ALL')) {
      const all = await this.prisma.user.findMany({
        where: { tenantId, status: 'ACTIVE' },
        select: { id: true },
        take: RECIPIENT_CAP,
      });
      all.forEach((u) => ids.add(u.id));
    } else {
      const [byDept, byTeam, byRole] = await Promise.all([
        this.prisma.employee.findMany({
          where: {
            tenantId,
            isDeleted: false,
            userId: { not: null },
            departmentId: { in: targets('DEPARTMENT') },
          },
          select: { userId: true },
          take: RECIPIENT_CAP,
        }),
        this.prisma.teamMember.findMany({
          where: { tenantId, teamId: { in: targets('TEAM') } },
          select: { userId: true },
          take: RECIPIENT_CAP,
        }),
        this.prisma.userRole.findMany({
          where: { tenantId, roleId: { in: targets('ROLE') } },
          select: { userId: true },
          take: RECIPIENT_CAP,
        }),
      ]);
      byDept.forEach((e) => e.userId && ids.add(e.userId));
      byTeam.forEach((m) => ids.add(m.userId));
      byRole.forEach((m) => ids.add(m.userId));
    }
    if (!ids.size) return [];
    const active = await this.prisma.user.findMany({
      where: { tenantId, status: 'ACTIVE', id: { in: [...ids] } },
      select: { id: true },
    });
    return active.map((u) => u.id);
  }

  private async buildEvent(
    tenantId: string,
    actorUserId: string | null,
    row: { id: string; title: string; audiences: AudienceRow[] },
  ) {
    const recipients = await this.recipientsOf(tenantId, row.audiences);
    if (!recipients.length) return null;
    return buildWiredWorkflowEvent('ANNOUNCEMENT_PUBLISHED', {
      tenantId,
      actorUserId,
      relatedEntityId: row.id,
      transitionId: workflowTransitionId('publish', row.id),
      metadata: {
        recipientUserIds: recipients,
        message: `New announcement: ${row.title}`,
        targetUrl: '/announcements',
      },
    });
  }

  async publish(user: AuthenticatedUser, id: string) {
    const existing = await this.prisma.announcement.findFirst({
      where: { id, tenantId: user.tenantId },
      select: SELECT,
    });
    if (!existing) throw this.notFound();
    if (existing.status !== 'DRAFT') {
      throw new ConflictException({
        code: 'ANNOUNCEMENT_STATE_CONFLICT',
        message: 'Only a draft can be published.',
      });
    }
    this.checkSchedule(null, existing.expiresAt);
    const now = new Date();
    const dueNow = !existing.publishAt || existing.publishAt <= now;
    const event = dueNow
      ? await this.buildEvent(user.tenantId, user.userId, existing)
      : null;
    let enqueued = false;
    const claimed = await this.prisma.$transaction(async (tx) => {
      const flipped = await tx.announcement.updateMany({
        where: { id, tenantId: user.tenantId, status: 'DRAFT' },
        data: {
          status: 'PUBLISHED',
          publishedAt: now,
          updatedById: user.userId,
          ...(dueNow ? { notifiedAt: now } : {}),
        },
      });
      if (flipped.count !== 1) return false;
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.PUBLISHED,
          entityType: 'Announcement',
          entityId: id,
          beforeSnapshot: { status: 'DRAFT' },
          afterSnapshot: { status: 'PUBLISHED', scheduled: !dueNow },
        },
        tx,
      );
      if (event) {
        enqueued = await this.notifications.enqueueWorkflowEventInTransaction(
          tx,
          event,
        );
      }
      return true;
    });
    if (!claimed) {
      throw new ConflictException({
        code: 'ANNOUNCEMENT_STATE_CONFLICT',
        message: 'Only a draft can be published.',
      });
    }
    if (event) {
      await this.notifications.emit({ ...event, workflowEnqueued: enqueued });
    }
    return this.get(user, id);
  }

  /** The sweep: announce a scheduled notice once its time has come. */
  async announceDue(now: Date = new Date()) {
    const due = await this.prisma.announcement.findMany({
      where: {
        status: 'PUBLISHED',
        notifiedAt: null,
        publishAt: { lte: now },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      select: {
        id: true,
        tenantId: true,
        title: true,
        audiences: { select: { type: true, targetId: true } },
      },
      take: 200,
    });
    let announced = 0;
    for (const row of due) {
      try {
        const event = await this.buildEvent(row.tenantId, null, row);
        let enqueued = false;
        const claimed = await this.prisma.$transaction(async (tx) => {
          const flipped = await tx.announcement.updateMany({
            where: { id: row.id, tenantId: row.tenantId, notifiedAt: null },
            data: { notifiedAt: now },
          });
          if (flipped.count !== 1) return false;
          if (event) {
            enqueued =
              await this.notifications.enqueueWorkflowEventInTransaction(
                tx,
                event,
              );
          }
          return true;
        });
        if (claimed && event) {
          await this.notifications.emit({
            ...event,
            workflowEnqueued: enqueued,
          });
        }
        if (claimed) announced += 1;
      } catch (error) {
        this.logger.error(
          `Announcing a scheduled notice failed: ${(error as Error).message}`,
        );
      }
    }
    return announced;
  }

  async archive(user: AuthenticatedUser, id: string) {
    const existing = await this.prisma.announcement.findFirst({
      where: { id, tenantId: user.tenantId },
      select: { id: true, status: true },
    });
    if (!existing) throw this.notFound();
    if (existing.status === 'ARCHIVED') {
      throw new ConflictException({
        code: 'ANNOUNCEMENT_STATE_CONFLICT',
        message: 'This announcement is already archived.',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.announcement.update({
        where: { id },
        data: { status: 'ARCHIVED', updatedById: user.userId },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.ARCHIVED,
          entityType: 'Announcement',
          entityId: id,
          beforeSnapshot: { status: existing.status },
          afterSnapshot: { status: 'ARCHIVED' },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  /** The caller's own read receipt. Only addressed, visible announcements can be marked, and only for yourself. */
  async markRead(user: AuthenticatedUser, id: string) {
    const caller = await this.callerOf(user);
    const row = await this.prisma.announcement.findFirst({
      where: { id, ...visibleWhere(user.tenantId, caller, new Date()) },
      select: { id: true },
    });
    if (!row) throw this.notFound();
    await this.prisma.$transaction(async (tx) => {
      const made = await tx.announcementRead.createMany({
        data: [
          { tenantId: user.tenantId, announcementId: id, userId: user.userId },
        ],
        skipDuplicates: true,
      });
      if (made.count === 1) {
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.READ,
            entityType: 'Announcement',
            entityId: id,
            beforeSnapshot: null,
            afterSnapshot: { read: true },
          },
          tx,
        );
      }
    });
    return { id, read: true };
  }

  /** Per-person receipts: everyone the audience reaches, with when they read it. Manage right only. */
  async receipts(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.announcement.findFirst({
      where: { id, tenantId: user.tenantId },
      select: {
        id: true,
        audiences: { select: { type: true, targetId: true } },
      },
    });
    if (!row) throw this.notFound();
    const [recipients, reads] = await Promise.all([
      this.recipientsOf(user.tenantId, row.audiences),
      this.prisma.announcementRead.findMany({
        where: { tenantId: user.tenantId, announcementId: id },
        select: { userId: true, readAt: true },
      }),
    ]);
    const everyone = new Set([...recipients, ...reads.map((r) => r.userId)]);
    const people = await this.prisma.user.findMany({
      where: { tenantId: user.tenantId, id: { in: [...everyone] } },
      select: { id: true, firstName: true, lastName: true },
    });
    const readAt = new Map(reads.map((r) => [r.userId, r.readAt]));
    const rows = people
      .map((p) => ({ name: fullName(p), readAt: readAt.get(p.id) ?? null }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return {
      audienceSize: recipients.length,
      readCount: rows.filter((r) => r.readAt).length,
      rows,
    };
  }
}
