import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../common/prisma/prisma.service';
import { WorkAssetCareService } from './work-asset-care.service';

/*
 * DP-MASTER WP-14.S5. Plans due maintenance and sends warranty and maintenance reminders on a
 * timer. Off unless WORK_ASSET_CARE_ENABLED=true, so a deploy that omits it starts no
 * background work. Safe to run on several instances and to run twice: planning is unique per
 * schedule and date, each reminder is claimed by a unique row first, and each tenant's pass
 * takes a transaction-scoped advisory lock so a second instance skips that tenant for the
 * tick. There is no request, so the tenant id is explicit and the audit actor is the system.
 * One tenant failing never stops the rest.
 */
const TICK_INTERVAL_MS = 60 * 60 * 1000;
const TENANT_BATCH = 100;
const LOCK_TX_TIMEOUT_MS = 5 * 60 * 1000;

export type CareTick = {
  tenants: number;
  planned: number;
  reminders: number;
  failed: number;
  lockedOut: number;
};

@Injectable()
export class WorkAssetCareScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WorkAssetCareScheduler.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly care: WorkAssetCareService,
  ) {}

  onModuleInit(): void {
    if (!this.isEnabled()) return;
    this.timer = setInterval(() => void this.tick(), TICK_INTERVAL_MS);
    this.timer.unref?.();
    this.logger.log(`Asset care every ${TICK_INTERVAL_MS}ms.`);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  isEnabled(): boolean {
    return this.config.get<string>('WORK_ASSET_CARE_ENABLED') === 'true';
  }

  private async tenantIds(after: string | undefined, only?: string[]) {
    const filter = {
      ...(only ? { tenantId: { in: only } } : {}),
      ...(after
        ? { tenantId: { ...(only ? { in: only } : {}), gt: after } }
        : {}),
    };
    const [a, b] = await Promise.all([
      this.prisma.workAssetMaintenanceSchedule.findMany({
        where: { isActive: true, ...filter },
        distinct: ['tenantId'],
        orderBy: { tenantId: 'asc' },
        select: { tenantId: true },
        take: TENANT_BATCH,
      }),
      this.prisma.workAsset.findMany({
        where: {
          warrantyExpiresOn: { not: null },
          status: 'ACTIVE',
          ...filter,
        },
        distinct: ['tenantId'],
        orderBy: { tenantId: 'asc' },
        select: { tenantId: true },
        take: TENANT_BATCH,
      }),
    ]);
    return [...new Set([...a, ...b].map((r) => r.tenantId))].sort();
  }

  async tick(
    options: { now?: Date; tenantIds?: string[] } = {},
  ): Promise<CareTick> {
    const result: CareTick = {
      tenants: 0,
      planned: 0,
      reminders: 0,
      failed: 0,
      lockedOut: 0,
    };
    if (this.running) return result;
    this.running = true;
    try {
      const now = options.now ?? new Date();
      let after: string | undefined;
      for (;;) {
        const batch = await this.tenantIds(after, options.tenantIds);
        if (batch.length === 0) break;
        for (const tenantId of batch) {
          result.tenants += 1;
          await this.runTenant(tenantId, now, result);
        }
        after = batch[batch.length - 1];
        if (batch.length < TENANT_BATCH) break;
      }
      return result;
    } finally {
      this.running = false;
    }
  }

  private async runTenant(tenantId: string, now: Date, result: CareTick) {
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const rows = await tx.$queryRaw<{ locked: boolean }[]>`
            SELECT pg_try_advisory_xact_lock(
              hashtext(${`work-asset-care:${tenantId}`})
            ) AS locked`;
          if (!rows[0]?.locked) {
            result.lockedOut += 1;
            return;
          }
          const pass = await this.care.runForTenant(tenantId, now, null);
          result.planned += pass.planned;
          result.reminders +=
            pass.maintenanceReminders + pass.warrantyReminders;
        },
        { timeout: LOCK_TX_TIMEOUT_MS, maxWait: 10_000 },
      );
    } catch (error) {
      result.failed += 1;
      this.logger.warn(
        `Asset care failed for tenant ${tenantId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
