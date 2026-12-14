import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DigestRunStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TENANT_FEATURE_KEYS } from '../../common/constants/tenant-features';
import { TenantEntitlementService } from '../../common/security/tenant-entitlement.service';
import { digestDue, type DigestCadenceName } from './digest-schedule';
import { WorkDigestRunsService } from './work-digest-runs.service';

/*
 * DP-MASTER WP-29.S1. Creates and sends the digests that have come due. Off unless
 * WORK_DIGEST_ENABLED=true, so a deploy that omits it starts no background work.
 *
 * Safe to run on several instances and to run twice:
 *  - one run per (subscription, period) is unique in the database, so a second
 *    instance or a retried tick reads the existing run instead of creating another;
 *  - delivery claims the run before it sends (see WorkDigestRunsService.deliver);
 *  - each tenant's pass takes a transaction-scoped Postgres advisory lock, so two
 *    instances do not both scan the tenant - the second skips it for this tick.
 *
 * Due is judged per subscription in ITS OWN zone, weekday set and send minute
 * (digest-schedule.ts). There is no request, so the tenant id is passed explicitly
 * and the subscriber's own access context is loaded to build their content.
 *
 * No spam:
 *  - at most one run per subscription per period, however many ticks run;
 *  - at most MAX_RUNS_PER_TENANT_PER_TICK new runs per tenant per tick; the rest are
 *    still due and are picked up by the next tick, in the same stable order;
 *  - a tenant that does not have work-management is skipped altogether.
 *
 * One tenant failing never stops the rest, and one subscription failing never stops
 * its tenant: the failure is logged, counted and, for a run, recorded on the run.
 */
const TICK_INTERVAL_MS = 5 * 60 * 1000;
const TENANT_BATCH = 100;
const LOCK_TX_TIMEOUT_MS = 5 * 60 * 1000;
const SUBSCRIPTION_BATCH = 2000;
/** New runs one tenant may create in one tick; the remainder carries to the next. */
export const MAX_RUNS_PER_TENANT_PER_TICK = 50;

export type DigestTick = {
  tenants: number;
  created: number;
  delivered: number;
  suppressed: number;
  pendingApproval: number;
  failedRuns: number;
  /** Due, but over the per-tenant cap: still due next tick. */
  deferred: number;
  skippedNotEntitled: number;
  failed: number;
  lockedOut: number;
};

@Injectable()
export class WorkDigestScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WorkDigestScheduler.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly runs: WorkDigestRunsService,
    private readonly entitlements: TenantEntitlementService,
  ) {}

  onModuleInit(): void {
    if (!this.isEnabled()) return;
    this.timer = setInterval(() => void this.tick(), TICK_INTERVAL_MS);
    this.timer.unref?.();
    this.logger.log(`Digest delivery every ${TICK_INTERVAL_MS}ms.`);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  isEnabled(): boolean {
    return this.config.get<string>('WORK_DIGEST_ENABLED') === 'true';
  }

  /** One pass over every tenant that has an active subscription. */
  async tick(
    options: { now?: Date; tenantIds?: string[]; maxRuns?: number } = {},
  ): Promise<DigestTick> {
    const result: DigestTick = {
      tenants: 0,
      created: 0,
      delivered: 0,
      suppressed: 0,
      pendingApproval: 0,
      failedRuns: 0,
      deferred: 0,
      skippedNotEntitled: 0,
      failed: 0,
      lockedOut: 0,
    };
    if (this.running) return result;
    this.running = true;
    try {
      const now = options.now ?? new Date();
      const cap = options.maxRuns ?? MAX_RUNS_PER_TENANT_PER_TICK;
      let after: string | undefined;
      for (;;) {
        const batch = await this.prisma.digestSubscription.findMany({
          where: {
            isActive: true,
            AND: [
              options.tenantIds ? { tenantId: { in: options.tenantIds } } : {},
              after ? { tenantId: { gt: after } } : {},
            ],
          },
          distinct: ['tenantId'],
          orderBy: { tenantId: 'asc' },
          select: { tenantId: true },
          take: TENANT_BATCH,
        });
        if (batch.length === 0) break;
        for (const { tenantId } of batch) {
          result.tenants += 1;
          await this.runTenant(tenantId, now, cap, result);
        }
        after = batch[batch.length - 1].tenantId;
        if (batch.length < TENANT_BATCH) break;
      }
      return result;
    } finally {
      this.running = false;
    }
  }

  private async runTenant(
    tenantId: string,
    now: Date,
    cap: number,
    result: DigestTick,
  ) {
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const rows = await tx.$queryRaw<{ locked: boolean }[]>`
            SELECT pg_try_advisory_xact_lock(
              hashtext(${`work-digest:${tenantId}`})
            ) AS locked`;
          if (!rows[0]?.locked) {
            result.lockedOut += 1;
            return;
          }
          if (
            !(await this.entitlements.isOffered(tenantId, [
              TENANT_FEATURE_KEYS.WORK_MANAGEMENT,
            ]))
          ) {
            result.skippedNotEntitled += 1;
            return;
          }
          await this.runs.releaseStaleClaims(tenantId, now);
          await this.passOverSubscriptions(tenantId, now, cap, result);
        },
        { timeout: LOCK_TX_TIMEOUT_MS, maxWait: 10_000 },
      );
    } catch (error) {
      result.failed += 1;
      this.logger.warn(
        `Digest pass failed for tenant ${tenantId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private async passOverSubscriptions(
    tenantId: string,
    now: Date,
    cap: number,
    result: DigestTick,
  ) {
    const subscriptions = await this.prisma.digestSubscription.findMany({
      where: { tenantId, isActive: true },
      select: {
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
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: SUBSCRIPTION_BATCH,
    });
    // Someone who left the tenant is not sent a failed run every period.
    const active = new Set(
      (
        await this.prisma.user.findMany({
          where: {
            tenantId,
            status: 'ACTIVE',
            id: { in: [...new Set(subscriptions.map((s) => s.userId))] },
          },
          select: { id: true },
        })
      ).map((u) => u.id),
    );
    let created = 0;
    for (const sub of subscriptions) {
      if (!active.has(sub.userId)) continue;
      try {
        const due = digestDue(
          {
            cadence: sub.cadence as DigestCadenceName,
            sendWeekdays: sub.sendWeekdays,
            sendMinutes: sub.sendMinutes,
            timezone: sub.timezone,
          },
          now,
        );
        if (!due.due) continue;
        const existing = await this.prisma.digestRun.findFirst({
          where: {
            tenantId,
            subscriptionId: sub.id,
            periodKey: due.period.periodKey,
          },
          select: { status: true, deliveredAt: true },
        });
        // Only a run that was made and never sent needs the tick again; a held
        // customer report waits for its approver, not for the clock.
        if (
          existing &&
          !(existing.status === DigestRunStatus.READY && !existing.deliveredAt)
        ) {
          continue;
        }
        if (!existing && created >= cap) {
          result.deferred += 1;
          continue;
        }
        const outcome = await this.runs.generate(sub, now, null);
        if (outcome.created) {
          created += 1;
          result.created += 1;
        }
        switch (outcome.run.status) {
          case DigestRunStatus.DELIVERED:
            result.delivered += 1;
            break;
          case DigestRunStatus.SUPPRESSED:
            result.suppressed += 1;
            break;
          case DigestRunStatus.PENDING_APPROVAL:
            result.pendingApproval += 1;
            break;
          case DigestRunStatus.FAILED:
            result.failedRuns += 1;
            break;
          default:
            break;
        }
      } catch (error) {
        result.failed += 1;
        this.logger.warn(
          `Digest ${sub.id} failed in tenant ${tenantId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  }
}
