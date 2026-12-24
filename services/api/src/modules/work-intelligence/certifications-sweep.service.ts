import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  buildWiredWorkflowEvent,
  workflowTransitionId,
} from '../workflows/workflow-registry';
import { EXPIRED_STAGE, reminderStageFor } from './certification-dates';
import { fromDateColumn } from './training-dates';
import { zoneDayKey } from './work-zone';
import { WorkZoneService } from './work-zone.service';

/*
 * DP-MASTER WP-12.S6. The certificate expiry sweep. For each verified, current certificate with
 * an expiry it works out the one reminder stage that is due now (the closest configured offset
 * still ahead, or "expired") and sends it once. The stage row and the durable workflow event
 * (ADR-0035) are written in one transaction, so a reminder is either recorded and queued or
 * not at all, and a second pass or a second instance sends nothing. "Today" is the tenant's day.
 */
@Injectable()
export class CertificationsSweepService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(CertificationsSweepService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly zones: WorkZoneService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.runSweep(), 15 * 60 * 1000);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async runSweep(now: Date = new Date()) {
    if (this.running) return { skipped: true as const, reminded: 0 };
    this.running = true;
    try {
      const tenants = await this.prisma.employeeCertification.findMany({
        where: { verification: 'VERIFIED', expiresOn: { not: null } },
        distinct: ['tenantId'],
        select: { tenantId: true },
      });
      let reminded = 0;
      for (const { tenantId } of tenants) {
        try {
          reminded += await this.sendReminders(tenantId, now);
        } catch (error) {
          this.logger.error(
            `Certificate sweep failed for a tenant: ${(error as Error).message}`,
          );
        }
      }
      return { skipped: false as const, reminded };
    } finally {
      this.running = false;
    }
  }

  async sendReminders(tenantId: string, now: Date) {
    const today = zoneDayKey(
      now.getTime(),
      await this.zones.tenantZone(tenantId),
    );
    const rows = await this.prisma.employeeCertification.findMany({
      where: {
        tenantId,
        verification: 'VERIFIED',
        supersededAt: null,
        expiresOn: { not: null },
        employee: { userId: { not: null } },
      },
      select: {
        id: true,
        expiresOn: true,
        type: { select: { name: true, reminderOffsetsDays: true } },
        employee: { select: { userId: true } },
        reminders: { select: { offsetDays: true } },
      },
      take: 5000,
    });
    let sent = 0;
    for (const row of rows) {
      const expiresOn = fromDateColumn(row.expiresOn);
      const stage = reminderStageFor(
        expiresOn,
        today,
        row.type.reminderOffsetsDays,
      );
      const userId = row.employee.userId;
      if (
        stage === null ||
        !userId ||
        row.reminders.some((r) => r.offsetDays === stage)
      ) {
        continue;
      }
      const message =
        stage === EXPIRED_STAGE
          ? `Your ${row.type.name} certificate has expired.`
          : `Your ${row.type.name} certificate expires on ${expiresOn}.`;
      const event = buildWiredWorkflowEvent('CERTIFICATION_EXPIRY_REMINDER', {
        tenantId,
        actorUserId: null,
        relatedEntityId: row.id,
        transitionId: workflowTransitionId('reminder', `${row.id}:${stage}`),
        metadata: {
          recipientUserIds: [userId],
          message,
          targetUrl: '/work/certifications',
        },
      });
      let enqueued = false;
      try {
        await this.prisma.$transaction(async (tx) => {
          await tx.certificationReminder.create({
            data: { tenantId, certificationId: row.id, offsetDays: stage },
          });
          enqueued = await this.notifications.enqueueWorkflowEventInTransaction(
            tx,
            event,
          );
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          continue;
        }
        throw error;
      }
      await this.notifications.emit({ ...event, workflowEnqueued: enqueued });
      sent += 1;
    }
    return sent;
  }
}
