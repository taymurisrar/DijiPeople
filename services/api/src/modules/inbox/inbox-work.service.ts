import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  NotificationStatus,
  OnboardingTaskStatus,
  Prisma,
} from '@prisma/client';
import {
  ENTITLEMENT_GATED_MODULES,
  TENANT_FEATURE_KEYS,
  type TenantFeatureKey,
} from '../../common/constants/tenant-features';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { satisfiesPermissionRequirement } from '../../common/security/permission-evaluation';
import { TenantEntitlementService } from '../../common/security/tenant-entitlement.service';
import { approvalModulesNotOffered } from '../dashboard/employee-workspace-scope';
import { ApprovalsService } from '../approvals/approvals.service';
import {
  INBOX_BULK_STATUSES,
  type BulkInboxStatusDto,
  type InboxWorkKind,
  type ListInboxWorkQueryDto,
} from './dto/inbox-work.dto';
import { InboxService } from './inbox.service';

/** The widest window a merged feed can address; narrow with `kind` to page deeper. */
const MERGE_WINDOW = 200;

export type InboxWorkItem = {
  key: string;
  kind: InboxWorkKind;
  title: string;
  summary: string | null;
  moduleKey: string;
  /** The id a notification about this item would carry, used for unread state. */
  relatedEntityId: string;
  href: string;
  createdAtUtc: Date;
  unread: boolean;
  requiresAction: true;
};

/** What each bulk status asks of the caller, checked once per call. */
const BULK_PRIVILEGE: Record<(typeof INBOX_BULK_STATUSES)[number], string> = {
  READ: 'inbox.markRead',
  DISMISSED: 'inbox.dismiss',
  ARCHIVED: 'inbox.archive',
};

/**
 * WP-13.S1 / WP-22.S1 — the unified work queue and the bulk status action.
 *
 * Nothing here owns data. The feed is composed from the approvals service, the
 * onboarding task table and the work-item table, each filtered to rows
 * addressed to the caller, and each shown only when the tenant's plan offers
 * the module and the caller holds the module's read privilege. "Unread" is
 * borrowed from the notification a source raised for the caller, so no new
 * read-state is stored.
 */
@Injectable()
export class InboxWorkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inbox: InboxService,
    private readonly approvals: ApprovalsService,
    private readonly entitlements: TenantEntitlementService,
  ) {}

  async listWork(user: AuthenticatedUser, query: ListInboxWorkQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 25;
    const kinds: InboxWorkKind[] = query.kind
      ? [query.kind]
      : ['approval', 'task', 'work-item'];
    // A single source can be paged exactly; a merge only within its window.
    const single = kinds.length === 1;
    const take = single ? pageSize : Math.min(MERGE_WINDOW, page * pageSize);
    const skip = single ? (page - 1) * pageSize : 0;

    const sources = await Promise.all(
      kinds.map((kind) => this.source(user, kind, take, skip)),
    );
    const total = sources.reduce((sum, source) => sum + source.total, 0);
    const merged = sources
      .flatMap((source) => source.items)
      .sort((a, b) => b.createdAtUtc.getTime() - a.createdAtUtc.getTime());

    const unreadKeys = await this.unreadKeys(user, merged);
    const items = merged.map((item) => ({
      ...item,
      unread: unreadKeys.has(item.key),
    }));
    const filtered = query.unread ? items.filter((item) => item.unread) : items;
    const windowed = single
      ? filtered
      : filtered.slice((page - 1) * pageSize, page * pageSize);

    return {
      items: windowed,
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      unreadCount: items.filter((item) => item.unread).length,
      sources: kinds,
    };
  }

  /**
   * Many of the caller's own notifications to one status.
   *
   * Authorization is two separate questions. The privilege depends on the
   * action (marking read, dismissing and archiving are three keys, checked
   * once because they do not vary by row), and ownership is per row: each id
   * goes through the same tenant-and-recipient lookup the single-row update
   * uses, so another user's notification, another tenant's, and one that does
   * not exist all answer the same `NOT_FOUND` — the endpoint is no oracle for
   * which ids exist.
   */
  async bulkUpdate(user: AuthenticatedUser, dto: BulkInboxStatusDto) {
    const required = BULK_PRIVILEGE[dto.status];
    if (
      !satisfiesPermissionRequirement(user, {
        legacyKeys: [required],
        rbac: [],
      })
    ) {
      throw new ForbiddenException({
        code: 'ACCESS_DENIED',
        message: `You do not have permission to ${dto.status.toLowerCase()} notifications.`,
      });
    }

    const ids = [...new Set(dto.ids)];
    const results: Array<{
      id: string;
      ok: boolean;
      reason?: 'NOT_FOUND';
    }> = [];
    for (const id of ids) {
      try {
        await this.inbox.updateStatus(user, id, dto.status);
        results.push({ id, ok: true });
      } catch (error) {
        if (!(error instanceof NotFoundException)) throw error;
        results.push({ id, ok: false, reason: 'NOT_FOUND' });
      }
    }
    return {
      status: dto.status,
      updated: results.filter((result) => result.ok).length,
      results,
    };
  }

  private isOffered(user: AuthenticatedUser, feature: TenantFeatureKey) {
    return this.entitlements.isOffered(user.tenantId, [feature]);
  }

  private can(user: AuthenticatedUser, key: string) {
    return satisfiesPermissionRequirement(user, {
      legacyKeys: [key],
      rbac: [],
    });
  }

  private async source(
    user: AuthenticatedUser,
    kind: InboxWorkKind,
    take: number,
    skip: number,
  ): Promise<{ total: number; items: InboxWorkItem[] }> {
    const empty = { total: 0, items: [] as InboxWorkItem[] };
    if (kind === 'approval') {
      const hidden = await approvalModulesNotOffered(
        ENTITLEMENT_GATED_MODULES,
        (feature) => this.isOffered(user, feature),
      );
      try {
        const pending = await this.approvals.listPendingForUser(user, {
          take: take + skip,
          excludeModuleKeys: hidden,
        });
        return {
          total: pending.total,
          items: pending.items.slice(skip).map((item) => ({
            key: `approval:${item.approvalId}`,
            kind: 'approval' as const,
            title: item.title,
            summary: item.requestNumber,
            moduleKey: item.moduleKey,
            relatedEntityId: item.entityId,
            href: `/approvals/${item.approvalId}`,
            createdAtUtc: item.assignedAtUtc,
            unread: false,
            requiresAction: true as const,
          })),
        };
      } catch (error) {
        // No approvals read privilege: the source is simply not offered.
        if (error instanceof ForbiddenException) return empty;
        throw error;
      }
    }

    if (kind === 'task') {
      if (
        !this.can(user, 'onboarding.read') ||
        !(await this.isOffered(user, TENANT_FEATURE_KEYS.ONBOARDING))
      ) {
        return empty;
      }
      const where: Prisma.OnboardingTaskWhereInput = {
        tenantId: user.tenantId,
        assignedUserId: user.userId,
        status: {
          in: [OnboardingTaskStatus.PENDING, OnboardingTaskStatus.IN_PROGRESS],
        },
      };
      const [total, rows] = await Promise.all([
        this.prisma.onboardingTask.count({ where }),
        this.prisma.onboardingTask.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          take,
          skip,
          select: {
            id: true,
            title: true,
            checklistGroup: true,
            createdAt: true,
            employeeOnboardingId: true,
          },
        }),
      ]);
      return {
        total,
        items: rows.map((row) => ({
          key: `task:${row.id}`,
          kind: 'task' as const,
          title: row.title,
          summary: row.checklistGroup,
          moduleKey: 'onboarding',
          relatedEntityId: row.id,
          href: `/onboarding/${row.employeeOnboardingId}`,
          createdAtUtc: row.createdAt,
          unread: false,
          requiresAction: true as const,
        })),
      };
    }

    if (
      !this.can(user, 'work-items.read') ||
      !(await this.isOffered(user, TENANT_FEATURE_KEYS.WORK_MANAGEMENT))
    ) {
      return empty;
    }
    const employee = await this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, userId: user.userId, isDeleted: false },
      select: { id: true },
    });
    if (!employee) return empty;
    const where: Prisma.WorkItemWhereInput = {
      tenantId: user.tenantId,
      ownerEmployeeId: employee.id,
      archivedAt: null,
      status: { in: ['OPEN', 'IN_PROGRESS', 'BLOCKED', 'IN_REVIEW'] },
    };
    const [total, rows] = await Promise.all([
      this.prisma.workItem.count({ where }),
      this.prisma.workItem.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take,
        skip,
        select: { id: true, title: true, status: true, createdAt: true },
      }),
    ]);
    return {
      total,
      items: rows.map((row) => ({
        key: `work-item:${row.id}`,
        kind: 'work-item' as const,
        title: row.title,
        summary: row.status.replace(/_/g, ' ').toLowerCase(),
        moduleKey: 'work',
        relatedEntityId: row.id,
        href: '/work/overview',
        createdAtUtc: row.createdAt,
        unread: false,
        requiresAction: true as const,
      })),
    };
  }

  /** Item keys the caller has an unread notification about. */
  private async unreadKeys(user: AuthenticatedUser, items: InboxWorkItem[]) {
    if (items.length === 0) return new Set<string>();
    const rows = await this.prisma.notification.findMany({
      where: {
        tenantId: user.tenantId,
        recipientUserId: user.userId,
        status: NotificationStatus.UNREAD,
        relatedEntityId: { in: items.map((item) => item.relatedEntityId) },
      },
      select: { relatedEntityId: true },
    });
    const unreadIds = new Set(rows.map((row) => row.relatedEntityId));
    return new Set(
      items
        .filter((item) => unreadIds.has(item.relatedEntityId))
        .map((item) => item.key),
    );
  }
}
