import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  DigestAudience,
  DigestRunStatus,
  NotificationChannel,
  NotificationType,
  Prisma,
  SecurityPrivilege,
} from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { employeeScopeWhere } from '../../common/security/employee-scope';
import { AuditService } from '../audit/audit.service';
import { NotificationOrchestratorService } from '../notifications/notification-orchestrator.service';
import {
  contentHash,
  itemCount,
  shapeForCadence,
  summaryLine,
  suppressionFor,
  type DigestContent,
  type SuppressionReason,
} from './digest-content';
import {
  digestPeriod,
  periodLabel,
  type DigestCadenceName,
} from './digest-schedule';
import type {
  ApproveDigestRunDto,
  ListDigestRunsDto,
} from './dto/work-digest.dto';
import {
  WorkDigestContentService,
  type SubscriptionNarrowing,
} from './work-digest-content.service';

/*
 * DP-MASTER WP-29.S1. One digest run per (subscription, period), and its delivery.
 *
 * Four rules carry the design:
 *
 *  - ONE run per subscription per period. The row is unique on (subscription,
 *    periodKey), so a retried job or a second instance loses the insert and reads
 *    the winner's row instead of sending again.
 *  - A run is DELIVERED at most once. Delivery first claims the run by compare-and-
 *    set (`deliveredAt` null -> now), so two callers cannot both send; a failure
 *    releases the claim and records why, visibly, as FAILED.
 *  - A customer report is never delivered without approval of its EXACT content.
 *    Approval names the content hash the approver read, and every later rebuild that
 *    produces a different hash drops the approval and holds the run again.
 *  - Nothing here sends mail directly: it goes through the notifications module
 *    (catalog -> orchestrator -> queue), as every tenant message does.
 */
export const DIGEST_EVENT_CODE = 'work.digest.ready';
/** The same event on the in-app path, which carries no template variables. */
const DIGEST_IN_APP_EVENT_CODE = DIGEST_EVENT_CODE;
/** A claimed run that never finished is shown as failed after this long. */
const STALE_CLAIM_MS = 15 * 60 * 1000;

const AUDIT = {
  APPROVED: 'WORK_DIGEST_RUN_APPROVED',
  RETRIED: 'WORK_DIGEST_RUN_RETRIED',
  DELIVERED: 'WORK_DIGEST_RUN_DELIVERED',
  FAILED: 'WORK_DIGEST_RUN_FAILED',
  INVALIDATED: 'WORK_DIGEST_APPROVAL_INVALIDATED',
} as const;

const SUB_SELECT = {
  id: true,
  tenantId: true,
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
} satisfies Prisma.DigestSubscriptionSelect;

export type SubscriptionRow = Prisma.DigestSubscriptionGetPayload<{
  select: typeof SUB_SELECT;
}>;

const RUN_SELECT = {
  id: true,
  tenantId: true,
  subscriptionId: true,
  periodKey: true,
  periodStart: true,
  periodEnd: true,
  status: true,
  contentHash: true,
  itemCount: true,
  requiresApproval: true,
  approvedById: true,
  approvedAt: true,
  deliveredAt: true,
  failureReason: true,
  createdAt: true,
  subscription: { select: SUB_SELECT },
} satisfies Prisma.DigestRunSelect;

type RunRow = Prisma.DigestRunGetPayload<{ select: typeof RUN_SELECT }>;

export type GenerateOutcome = { run: PresentedRun; created: boolean };

type PresentedRun = ReturnType<WorkDigestRunsService['presentRun']>;

function describe(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.slice(0, 500);
}

function isUniqueViolation(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

@Injectable()
export class WorkDigestRunsService {
  private readonly logger = new Logger(WorkDigestRunsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly content: WorkDigestContentService,
    private readonly notifications: NotificationOrchestratorService,
  ) {}

  // ---------------------------------------------------------- presenting

  presentRun(run: RunRow, extra: { subscriberName?: string | null } = {}) {
    const { subscription, ...rest } = run;
    return {
      ...rest,
      audience: subscription.audience,
      cadence: subscription.cadence,
      channel: subscription.channel,
      subscriberUserId: subscription.userId,
      subscriberName: extra.subscriberName ?? null,
    };
  }

  private suppressionOf(content: unknown): SuppressionReason | null {
    const reason = (content as { suppressionReason?: unknown } | null)
      ?.suppressionReason;
    return reason === 'NO_EXCEPTIONS' || reason === 'UNCHANGED' ? reason : null;
  }

  private narrowingOf(sub: SubscriptionRow): SubscriptionNarrowing {
    return {
      audience: sub.audience,
      projectId: sub.projectId,
      teamId: sub.teamId,
      customerId: sub.customerId,
    };
  }

  // ----------------------------------------------------------- generation

  /**
   * The run for this subscription's CURRENT period, created if absent. Safe to call
   * from any number of ticks and instances at once: the loser of the insert reads the
   * winner's row. Used by the scheduler and by "generate now".
   */
  async generate(
    sub: SubscriptionRow,
    now: Date,
    actorUserId: string | null,
  ): Promise<GenerateOutcome> {
    const period = digestPeriod(
      sub.cadence as DigestCadenceName,
      now,
      sub.timezone,
    );
    const existing = await this.findRun(sub.tenantId, sub.id, period.periodKey);
    if (existing) {
      return { run: await this.resume(existing, sub, now), created: false };
    }

    let built:
      | { ok: true; content: DigestContent; hash: string }
      | { ok: false; reason: string };
    try {
      const subscriber = await this.content.loadSubscriber(
        sub.userId,
        sub.tenantId,
      );
      const content = shapeForCadence(
        await this.content.build(
          subscriber,
          this.narrowingOf(sub),
          {
            key: period.periodKey,
            start: period.periodStart,
            end: period.periodEnd,
          },
          now,
          sub.timezone,
        ),
        sub.cadence,
      );
      built = { ok: true, content, hash: contentHash(content) };
    } catch (error) {
      built = { ok: false, reason: describe(error) };
    }

    const requiresApproval = sub.audience === DigestAudience.CUSTOMER;
    let status: DigestRunStatus;
    let stored: Prisma.InputJsonValue | undefined;
    let failureReason: string | null = null;
    if (!built.ok) {
      status = DigestRunStatus.FAILED;
      failureReason = built.reason;
    } else {
      const previous = await this.prisma.digestRun.findFirst({
        where: {
          tenantId: sub.tenantId,
          subscriptionId: sub.id,
          status: DigestRunStatus.DELIVERED,
        },
        orderBy: [{ deliveredAt: 'desc' }, { id: 'asc' }],
        select: { contentHash: true },
      });
      const suppression = suppressionFor({
        cadence: sub.cadence,
        content: built.content,
        hash: built.hash,
        previousDeliveredHash: previous?.contentHash ?? null,
      });
      if (suppression) {
        status = DigestRunStatus.SUPPRESSED;
        stored = {
          ...built.content,
          suppressionReason: suppression,
        } as unknown as Prisma.InputJsonValue;
      } else {
        status = requiresApproval
          ? DigestRunStatus.PENDING_APPROVAL
          : DigestRunStatus.READY;
        stored = built.content as unknown as Prisma.InputJsonValue;
      }
    }

    let createdId: string;
    try {
      const row = await this.prisma.digestRun.create({
        data: {
          tenantId: sub.tenantId,
          subscriptionId: sub.id,
          periodKey: period.periodKey,
          periodStart: period.periodStart,
          periodEnd: period.periodEnd,
          status,
          contentHash: built.ok ? built.hash : null,
          itemCount: built.ok ? itemCount(built.content) : 0,
          requiresApproval,
          failureReason,
          ...(stored ? { content: stored } : {}),
        },
        select: { id: true },
      });
      createdId = row.id;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Another tick or instance created it first: that one delivers it.
      const winner = await this.findRun(sub.tenantId, sub.id, period.periodKey);
      if (!winner) throw error;
      return { run: await this.presentWithName(winner), created: false };
    }

    if (status === DigestRunStatus.READY) {
      await this.deliver(sub.tenantId, createdId, actorUserId);
    }
    const final = await this.findRunById(sub.tenantId, createdId);
    return { run: await this.presentWithName(final), created: true };
  }

  private async findRun(tenantId: string, subscriptionId: string, key: string) {
    return this.prisma.digestRun.findFirst({
      where: { tenantId, subscriptionId, periodKey: key },
      select: RUN_SELECT,
    });
  }

  private async findRunById(tenantId: string, id: string) {
    const run = await this.prisma.digestRun.findFirst({
      where: { id, tenantId },
      select: RUN_SELECT,
    });
    if (!run) this.notFound();
    return run;
  }

  private async presentWithName(run: RunRow) {
    const user = await this.prisma.user.findFirst({
      where: { id: run.subscription.userId, tenantId: run.tenantId },
      select: { firstName: true, lastName: true },
    });
    return this.presentRun(run, {
      subscriberName: user ? `${user.firstName} ${user.lastName}`.trim() : null,
    });
  }

  /**
   * What an existing run needs on a repeat call. A run that was sent or suppressed is
   * left alone. One that is still waiting is rebuilt, so a customer report whose
   * content moved under an approval loses that approval instead of being sent.
   */
  private async resume(run: RunRow, sub: SubscriptionRow, now: Date) {
    if (
      run.status === DigestRunStatus.PENDING_APPROVAL ||
      run.status === DigestRunStatus.READY
    ) {
      await this.refreshIfChanged(run, sub, now);
      if (run.status === DigestRunStatus.READY) {
        await this.deliver(run.tenantId, run.id, null);
      }
    }
    return this.presentWithName(await this.findRunById(run.tenantId, run.id));
  }

  /**
   * Rebuild a waiting run. A changed body replaces the stored one, and for a run
   * that needs approval it drops any approval and holds the run again: approval
   * belongs to one exact content, not to a run.
   */
  private async refreshIfChanged(
    run: RunRow,
    sub: SubscriptionRow,
    now: Date,
  ): Promise<boolean> {
    let fresh: DigestContent;
    try {
      const subscriber = await this.content.loadSubscriber(
        sub.userId,
        sub.tenantId,
      );
      fresh = shapeForCadence(
        await this.content.build(
          subscriber,
          this.narrowingOf(sub),
          {
            key: run.periodKey,
            start: run.periodStart,
            end: run.periodEnd,
          },
          now,
          sub.timezone,
        ),
        sub.cadence,
      );
    } catch (error) {
      await this.fail(run, describe(error));
      return true;
    }
    const hash = contentHash(fresh);
    if (hash === run.contentHash) return false;
    const invalidate = run.requiresApproval;
    const updated = await this.prisma.digestRun.updateMany({
      where: {
        id: run.id,
        tenantId: run.tenantId,
        status: {
          in: [DigestRunStatus.PENDING_APPROVAL, DigestRunStatus.READY],
        },
        deliveredAt: null,
        contentHash: run.contentHash,
      },
      data: {
        contentHash: hash,
        itemCount: itemCount(fresh),
        content: fresh as unknown as Prisma.InputJsonValue,
        ...(invalidate
          ? {
              status: DigestRunStatus.PENDING_APPROVAL,
              approvedById: null,
              approvedAt: null,
            }
          : {}),
      },
    });
    if (updated.count === 1 && invalidate && run.approvedAt) {
      await this.audit.log({
        tenantId: run.tenantId,
        actorUserId: null,
        action: AUDIT.INVALIDATED,
        entityType: 'DigestRun',
        entityId: run.id,
        sourceModule: 'work-digests',
        beforeSnapshot: {
          contentHash: run.contentHash,
          approvedAt: run.approvedAt,
        },
        afterSnapshot: { contentHash: hash, approvedAt: null },
      });
    }
    return updated.count === 1;
  }

  private async fail(run: RunRow, reason: string) {
    await this.prisma.digestRun.updateMany({
      where: {
        id: run.id,
        tenantId: run.tenantId,
        status: {
          in: [DigestRunStatus.PENDING_APPROVAL, DigestRunStatus.READY],
        },
      },
      data: {
        status: DigestRunStatus.FAILED,
        failureReason: reason,
        deliveredAt: null,
      },
    });
  }

  // ------------------------------------------------------------- delivery

  /**
   * Send a READY run. Refuses a customer report that is not approved, and claims the
   * run before sending so a concurrent caller cannot send it a second time.
   */
  async deliver(
    tenantId: string,
    runId: string,
    actorUserId: string | null,
  ): Promise<'DELIVERED' | 'NOT_READY' | 'NOT_APPROVED' | 'FAILED'> {
    const run = await this.prisma.digestRun.findFirst({
      where: { id: runId, tenantId },
      select: { ...RUN_SELECT, content: true },
    });
    if (!run || run.status !== DigestRunStatus.READY) return 'NOT_READY';
    if (run.requiresApproval && (!run.approvedAt || !run.approvedById)) {
      return 'NOT_APPROVED';
    }
    // The approved content is exactly what is sent: if the facts moved since, the
    // approval no longer covers them, so the run goes back to be approved again.
    if (run.requiresApproval) {
      const changed = await this.refreshIfChanged(
        run,
        run.subscription,
        new Date(),
      );
      if (changed) return 'NOT_APPROVED';
    }

    const claimed = await this.prisma.digestRun.updateMany({
      where: {
        id: run.id,
        tenantId: run.tenantId,
        status: DigestRunStatus.READY,
        deliveredAt: null,
      },
      data: { deliveredAt: new Date(), failureReason: null },
    });
    if (claimed.count !== 1) return 'NOT_READY';

    try {
      const content = run.content as unknown as DigestContent;
      await this.send(run, content, run.subscription);
      await this.prisma.digestRun.updateMany({
        where: { id: run.id, tenantId: run.tenantId },
        data: { status: DigestRunStatus.DELIVERED },
      });
      await this.audit.log({
        tenantId: run.tenantId,
        actorUserId,
        action: AUDIT.DELIVERED,
        entityType: 'DigestRun',
        entityId: run.id,
        sourceModule: 'work-digests',
        afterSnapshot: {
          subscriptionId: run.subscriptionId,
          channel: run.subscription.channel,
          contentHash: run.contentHash,
        },
      });
      return 'DELIVERED';
    } catch (error) {
      const reason = describe(error);
      await this.prisma.digestRun.updateMany({
        where: { id: run.id, tenantId: run.tenantId },
        data: {
          status: DigestRunStatus.FAILED,
          deliveredAt: null,
          failureReason: reason,
        },
      });
      await this.audit.log({
        tenantId: run.tenantId,
        actorUserId,
        action: AUDIT.FAILED,
        entityType: 'DigestRun',
        entityId: run.id,
        sourceModule: 'work-digests',
        afterSnapshot: { subscriptionId: run.subscriptionId, reason },
      });
      this.logger.warn(`Digest ${run.id} delivery failed: ${reason}`);
      return 'FAILED';
    }
  }

  private async send(
    run: RunRow,
    content: DigestContent,
    sub: SubscriptionRow,
  ) {
    const recipient = await this.prisma.user.findFirst({
      where: { id: sub.userId, tenantId: run.tenantId, status: 'ACTIVE' },
      select: {
        email: true,
        firstName: true,
        lastName: true,
        tenant: { select: { name: true } },
      },
    });
    if (!recipient) throw new Error('The subscriber is no longer active.');
    const summary = summaryLine(content);
    if (sub.channel === 'EMAIL') {
      const result = await this.notifications.dispatch({
        tenantId: run.tenantId,
        eventCode: DIGEST_EVENT_CODE,
        channels: [NotificationChannel.EMAIL],
        sourceModule: 'work-digests',
        correlationId: run.id,
        requestedByUserId: null,
        scope: { userId: sub.userId },
        email: {
          recipient: recipient.email,
          variables: {
            tenantName: recipient.tenant.name,
            recipientName:
              `${recipient.firstName} ${recipient.lastName}`.trim() ||
              recipient.email,
            digestTitle: content.title,
            periodLabel: periodLabel(
              {
                periodKey: run.periodKey,
                localDate: '',
                periodStart: run.periodStart,
                periodEnd: run.periodEnd,
              },
              sub.timezone,
            ),
            summaryLine: summary,
            itemCount: run.itemCount,
          },
          metadata: { runId: run.id, subscriptionId: sub.id },
        },
      });
      if (!result.email || !result.email.sent || result.email.skipped) {
        throw new Error(
          `The email was not sent (${result.email?.status ?? 'no result'}).`,
        );
      }
      return;
    }
    await this.notifications.dispatch({
      tenantId: run.tenantId,
      eventCode: DIGEST_IN_APP_EVENT_CODE,
      channels: [NotificationChannel.IN_APP],
      sourceModule: 'work-digests',
      correlationId: run.id,
      requestedByUserId: null,
      scope: { userId: sub.userId },
      inApp: {
        title: content.title,
        body: summary,
        targetUrl: `/work/digests?run=${run.id}`,
        recipientUserIds: [sub.userId],
        type: NotificationType.INFO,
        payload: { runId: run.id, subscriptionId: sub.id },
      },
    });
  }

  /** Runs left claimed by a worker that died are shown as failed, so they can be retried. */
  async releaseStaleClaims(tenantId: string, now: Date): Promise<number> {
    const stale = await this.prisma.digestRun.updateMany({
      where: {
        tenantId,
        status: DigestRunStatus.READY,
        deliveredAt: { lt: new Date(now.getTime() - STALE_CLAIM_MS) },
      },
      data: {
        status: DigestRunStatus.FAILED,
        deliveredAt: null,
        failureReason: 'Delivery was interrupted before it finished.',
      },
    });
    return stale.count;
  }

  // -------------------------------------------------------- user actions

  async generateNow(user: AuthenticatedUser, subscriptionId: string) {
    const sub = await this.prisma.digestSubscription.findFirst({
      where: {
        id: subscriptionId,
        tenantId: user.tenantId,
        userId: user.userId,
      },
      select: SUB_SELECT,
    });
    if (!sub) {
      throw new NotFoundException({
        code: 'WORK_DIGEST_SUBSCRIPTION_NOT_FOUND',
        message: 'Subscription was not found.',
      });
    }
    if (!sub.isActive) {
      throw new ConflictException({
        code: 'WORK_DIGEST_SUBSCRIPTION_DISABLED',
        message: 'The subscription is switched off.',
      });
    }
    return this.generate(sub, new Date(), user.userId);
  }

  /**
   * Retry a failed run. Idempotent: a run that is not failed (already delivered, or
   * already retried by someone else) is returned as it is, never sent again.
   */
  async retry(user: AuthenticatedUser, id: string) {
    const run = await this.ownRun(user, id);
    if (run.status !== DigestRunStatus.FAILED) {
      return { run: await this.presentWithName(run), retried: false };
    }
    // A failure while building has no content yet: build it now.
    const subscriber = await this.content
      .loadSubscriber(run.subscription.userId, run.tenantId)
      .catch(() => null);
    if (!subscriber) {
      return { run: await this.presentWithName(run), retried: false };
    }
    const stored = await this.prisma.digestRun.findFirst({
      where: { id, tenantId: user.tenantId },
      select: { content: true },
    });
    let invalidated = false;
    if (!stored?.content || run.requiresApproval) {
      // Rebuild so a customer report whose facts moved is held for new approval,
      // and so a run that never had content gets some.
      invalidated = await this.rebuildFailed(run);
    }
    const released = await this.prisma.digestRun.updateMany({
      where: {
        id,
        tenantId: user.tenantId,
        status: DigestRunStatus.FAILED,
        content: { not: Prisma.DbNull },
        ...(run.requiresApproval ? { approvedAt: { not: null } } : {}),
      },
      data: { status: DigestRunStatus.READY, failureReason: null },
    });
    await this.audit.log({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: AUDIT.RETRIED,
      entityType: 'DigestRun',
      entityId: id,
      sourceModule: 'work-digests',
      afterSnapshot: { released: released.count === 1, invalidated },
    });
    if (released.count === 1)
      await this.deliver(user.tenantId, id, user.userId);
    return {
      run: await this.presentWithName(
        await this.findRunById(user.tenantId, id),
      ),
      retried: released.count === 1,
    };
  }

  /** Rebuild a FAILED run in place. Returns true when its approval had to be dropped. */
  private async rebuildFailed(run: RunRow): Promise<boolean> {
    let fresh: DigestContent;
    try {
      const subscriber = await this.content.loadSubscriber(
        run.subscription.userId,
        run.tenantId,
      );
      fresh = shapeForCadence(
        await this.content.build(
          subscriber,
          this.narrowingOf(run.subscription),
          { key: run.periodKey, start: run.periodStart, end: run.periodEnd },
          new Date(),
          run.subscription.timezone,
        ),
        run.subscription.cadence,
      );
    } catch (error) {
      await this.prisma.digestRun.updateMany({
        where: { id: run.id, tenantId: run.tenantId },
        data: { failureReason: describe(error) },
      });
      return false;
    }
    const hash = contentHash(fresh);
    const changed = hash !== run.contentHash;
    const drop = run.requiresApproval && changed;
    const quiet =
      run.subscription.cadence === 'EXCEPTION_ONLY' &&
      fresh.exceptionCount === 0;
    await this.prisma.digestRun.updateMany({
      where: {
        id: run.id,
        tenantId: run.tenantId,
        status: DigestRunStatus.FAILED,
      },
      data: {
        contentHash: hash,
        itemCount: itemCount(fresh),
        content: (quiet
          ? { ...fresh, suppressionReason: 'NO_EXCEPTIONS' }
          : fresh) as unknown as Prisma.InputJsonValue,
        ...(quiet
          ? { status: DigestRunStatus.SUPPRESSED, failureReason: null }
          : {}),
        ...(drop && !quiet
          ? {
              status: DigestRunStatus.PENDING_APPROVAL,
              approvedById: null,
              approvedAt: null,
              failureReason: null,
            }
          : {}),
      },
    });
    if (drop && run.approvedAt) {
      await this.audit.log({
        tenantId: run.tenantId,
        actorUserId: null,
        action: AUDIT.INVALIDATED,
        entityType: 'DigestRun',
        entityId: run.id,
        sourceModule: 'work-digests',
        beforeSnapshot: {
          contentHash: run.contentHash,
          approvedAt: run.approvedAt,
        },
        afterSnapshot: { contentHash: hash, approvedAt: null },
      });
    }
    return drop;
  }

  /** May this person approve this run: manage reach over every project it reports on. */
  private async canApprove(user: AuthenticatedUser, run: RunRow) {
    if (!run.requiresApproval) return false;
    const sub = run.subscription;
    const projectIds = await this.content.customerProjectIds(run.tenantId, sub);
    if (projectIds.length === 0) return false;
    for (const projectId of projectIds) {
      if (!(await this.content.canManageProject(user, projectId))) return false;
    }
    return true;
  }

  async approve(user: AuthenticatedUser, id: string, dto: ApproveDigestRunDto) {
    const run = await this.findRunById(user.tenantId, id);
    if (!(await this.canApprove(user, run))) {
      // Not an approver: the run does not exist for this caller.
      this.notFound();
    }
    if (run.status === DigestRunStatus.DELIVERED) {
      return { run: await this.presentWithName(run), approved: false };
    }
    if (run.status !== DigestRunStatus.PENDING_APPROVAL) {
      throw new ConflictException({
        code: 'WORK_DIGEST_RUN_NOT_PENDING',
        message: 'This report is not waiting for approval.',
      });
    }
    if (run.contentHash !== dto.contentHash) {
      throw new ConflictException({
        code: 'WORK_DIGEST_CONTENT_CHANGED',
        message: 'The report changed. Read it again before approving.',
      });
    }
    const approved = await this.prisma.digestRun.updateMany({
      where: {
        id,
        tenantId: user.tenantId,
        status: DigestRunStatus.PENDING_APPROVAL,
        contentHash: dto.contentHash,
      },
      data: {
        status: DigestRunStatus.READY,
        approvedById: user.userId,
        approvedAt: new Date(),
      },
    });
    if (approved.count !== 1) {
      throw new ConflictException({
        code: 'WORK_DIGEST_CONTENT_CHANGED',
        message: 'The report changed. Read it again before approving.',
      });
    }
    await this.audit.log({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: AUDIT.APPROVED,
      entityType: 'DigestRun',
      entityId: id,
      sourceModule: 'work-digests',
      afterSnapshot: { contentHash: dto.contentHash },
    });
    await this.deliver(user.tenantId, id, user.userId);
    const after = await this.findRunById(user.tenantId, id);
    return {
      run: await this.presentWithName(after),
      approved: after.status !== DigestRunStatus.PENDING_APPROVAL,
    };
  }

  // -------------------------------------------------------------- reading

  private async ownRun(user: AuthenticatedUser, id: string) {
    const run = await this.prisma.digestRun.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        subscription: { userId: user.userId },
      },
      select: RUN_SELECT,
    });
    if (!run) this.notFound();
    return run;
  }

  private notFound(): never {
    throw new NotFoundException({
      code: 'WORK_DIGEST_RUN_NOT_FOUND',
      message: 'Digest was not found.',
    });
  }

  async list(user: AuthenticatedUser, query: ListDigestRunsDto) {
    const take = query.take ?? 50;
    const skip = query.skip ?? 0;
    const scope = query.scope ?? 'own';
    let where: Prisma.DigestRunWhereInput;
    if (scope === 'managed') {
      const people = employeeScopeWhere(user, SecurityPrivilege.WRITE);
      if (people === null) return { items: [], total: 0 };
      const staff = await this.prisma.employee.findMany({
        where: { AND: [{ tenantId: user.tenantId }, people] },
        select: { userId: true },
        take: 20_000,
      });
      const userIds = staff
        .map((s) => s.userId)
        .filter((u): u is string => !!u && u !== user.userId);
      if (userIds.length === 0) return { items: [], total: 0 };
      where = {
        tenantId: user.tenantId,
        subscription: { userId: { in: userIds } },
      };
    } else if (scope === 'approvals') {
      where = {
        tenantId: user.tenantId,
        requiresApproval: true,
        status: DigestRunStatus.PENDING_APPROVAL,
      };
    } else {
      where = {
        tenantId: user.tenantId,
        subscription: { userId: user.userId },
      };
    }
    if (query.status && scope !== 'approvals') where.status = query.status;
    if (query.subscriptionId) where.subscriptionId = query.subscriptionId;

    if (scope === 'approvals') {
      const candidates = await this.prisma.digestRun.findMany({
        where,
        select: RUN_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: 200,
      });
      const mine: RunRow[] = [];
      for (const candidate of candidates) {
        if (await this.canApprove(user, candidate)) mine.push(candidate);
      }
      const page = mine.slice(skip, skip + take);
      return {
        items: await Promise.all(page.map((r) => this.presentWithName(r))),
        total: mine.length,
      };
    }

    const [rows, total] = await Promise.all([
      this.prisma.digestRun.findMany({
        where,
        select: RUN_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take,
        skip,
      }),
      this.prisma.digestRun.count({ where }),
    ]);
    const content = await this.prisma.digestRun.findMany({
      where: { id: { in: rows.map((r) => r.id) }, tenantId: user.tenantId },
      select: { id: true, content: true },
    });
    const suppression = new Map(
      content.map((c) => [c.id, this.suppressionOf(c.content)]),
    );
    const names = await this.prisma.user.findMany({
      where: {
        tenantId: user.tenantId,
        id: { in: [...new Set(rows.map((r) => r.subscription.userId))] },
      },
      select: { id: true, firstName: true, lastName: true },
    });
    const nameOf = new Map(
      names.map((n) => [n.id, `${n.firstName} ${n.lastName}`.trim()]),
    );
    return {
      items: rows.map((r) => ({
        ...this.presentRun(r, {
          subscriberName: nameOf.get(r.subscription.userId) ?? null,
        }),
        suppressionReason: suppression.get(r.id) ?? null,
      })),
      total,
    };
  }

  /** The content: to its subscriber, or to an approver of a customer report. Nobody else. */
  async get(user: AuthenticatedUser, id: string) {
    const run = await this.prisma.digestRun.findFirst({
      where: { id, tenantId: user.tenantId },
      select: { ...RUN_SELECT, content: true },
    });
    if (!run) this.notFound();
    const isSubscriber = run.subscription.userId === user.userId;
    if (isSubscriber) {
      // A person who has since lost the reach reads nothing of what it once allowed.
      try {
        await this.content.assertEntitled(
          user,
          this.narrowingOf(run.subscription),
        );
      } catch (error) {
        if (error instanceof ForbiddenException) this.notFound();
        throw error;
      }
    } else if (!(await this.canApprove(user, run))) {
      this.notFound();
    }
    const { content, ...rest } = run;
    return {
      ...(await this.presentWithName(rest)),
      content: content as unknown as DigestContent | null,
      suppressionReason: this.suppressionOf(content),
    };
  }
}
