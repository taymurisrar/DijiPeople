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
import {
  dueLabelFrom,
  fromDateColumn,
  reminderKindFor,
  type ReminderKind,
} from './training-dates';
import { TrainingAssignmentsService } from './training-assignments.service';
import { zoneDayKey } from './work-zone';
import { WorkZoneService } from './work-zone.service';

/*
 * DP-MASTER WP-12.S4. The training sweep: (1) applies auto-assignment rules, (2) sends the
 * due-soon, due-today and overdue reminders. Both halves are idempotent, so running the sweep
 * twice, or on two instances, does the work once:
 *  - rules: unique (rule, employee) and the one-open-assignment guard;
 *  - reminders: unique (assignment, kind) written in the same transaction as the durable
 *    workflow event (ADR-0035), so a reminder is either fully recorded and queued or not at all.
 * "Today" and the joiner window are read in the tenant's zone, never the server's.
 */
const REMINDER_TEXT: Record<ReminderKind, (title: string) => string> = {
  DUE_SOON: (t) => `Training "${t}" is due soon.`,
  DUE_TODAY: (t) => `Training "${t}" is due today.`,
  OVERDUE: (t) => `Training "${t}" is overdue.`,
};

@Injectable()
export class TrainingSweepService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TrainingSweepService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly zones: WorkZoneService,
    private readonly assignments: TrainingAssignmentsService,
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

  /** One pass over every tenant; never throws into the timer. */
  async runSweep(now: Date = new Date()) {
    if (this.running) return { skipped: true as const };
    this.running = true;
    try {
      const tenants = await this.prisma.trainingAssignmentRule.findMany({
        where: { isActive: true },
        distinct: ['tenantId'],
        select: { tenantId: true },
      });
      const open = await this.prisma.trainingAssignment.findMany({
        where: { status: { in: ['ASSIGNED', 'IN_PROGRESS'] } },
        distinct: ['tenantId'],
        select: { tenantId: true },
      });
      const ids = new Set([...tenants, ...open].map((t) => t.tenantId));
      let assigned = 0;
      let reminded = 0;
      for (const tenantId of ids) {
        try {
          assigned += await this.applyRules(tenantId, now);
          reminded += await this.sendReminders(tenantId, now);
        } catch (error) {
          this.logger.error(
            `Training sweep failed for a tenant: ${(error as Error).message}`,
          );
        }
      }
      return { skipped: false as const, assigned, reminded };
    } finally {
      this.running = false;
    }
  }

  /** Assign every active rule's course to each matching person who does not have it yet. */
  async applyRules(tenantId: string, now: Date, onlyRuleId?: string) {
    const rules = await this.prisma.trainingAssignmentRule.findMany({
      where: {
        tenantId,
        isActive: true,
        ...(onlyRuleId ? { id: onlyRuleId } : {}),
        course: { isArchived: false, publishedVersionId: { not: null } },
      },
      select: {
        id: true,
        courseId: true,
        roleKeys: true,
        levelIds: true,
        onlyJoinersFrom: true,
        dueInDays: true,
        isMandatory: true,
        countsAsWorkTime: true,
        requiresApproval: true,
        course: { select: { publishedVersionId: true } },
      },
    });
    if (!rules.length) return 0;
    const zone = await this.zones.tenantZone(tenantId);
    const due = (days: number) => dueLabelFrom(now.getTime(), zone, days);
    let made = 0;
    for (const rule of rules) {
      const versionId = rule.course.publishedVersionId;
      if (!versionId) continue;
      const audience: Prisma.EmployeeWhereInput[] = [];
      if (rule.roleKeys.length) {
        audience.push({
          user: {
            userRoles: { some: { role: { key: { in: rule.roleKeys } } } },
          },
        });
      }
      if (rule.levelIds.length) {
        audience.push({ employeeLevelId: { in: rule.levelIds } });
      }
      const people = await this.prisma.employee.findMany({
        where: {
          tenantId,
          isDeleted: false,
          employmentStatus: { in: ['ACTIVE', 'PROBATION', 'NOTICE'] },
          OR: audience,
          ...(rule.onlyJoinersFrom
            ? { hireDate: { gte: rule.onlyJoinersFrom } }
            : {}),
          // Exactly once per rule and person, even after the assignment is completed.
          trainingAssignments: { none: { ruleId: rule.id } },
        },
        select: { id: true },
        take: 1000,
      });
      for (const person of people) {
        const result = await this.assignments.createOne(
          { tenantId, userId: null },
          {
            employeeId: person.id,
            courseId: rule.courseId,
            versionId,
            dueOn: due(rule.dueInDays),
            isMandatory: rule.isMandatory,
            countsAsWorkTime: rule.countsAsWorkTime,
            requiresApproval: rule.requiresApproval,
            source: 'RULE',
            ruleId: rule.id,
            assignedById: null,
          },
        );
        if (!result.skipped) made += 1;
      }
    }
    return made;
  }

  async sendReminders(tenantId: string, now: Date) {
    const zone = await this.zones.tenantZone(tenantId);
    const today = zoneDayKey(now.getTime(), zone);
    const rows = await this.prisma.trainingAssignment.findMany({
      where: {
        tenantId,
        status: { in: ['ASSIGNED', 'IN_PROGRESS'] },
        dueOn: { not: null },
        employee: { userId: { not: null } },
      },
      select: {
        id: true,
        dueOn: true,
        version: { select: { title: true } },
        employee: { select: { userId: true } },
        reminders: { select: { kind: true } },
      },
      take: 5000,
    });
    let sent = 0;
    for (const row of rows) {
      const kind = reminderKindFor(fromDateColumn(row.dueOn), today);
      const userId = row.employee.userId;
      if (!kind || !userId || row.reminders.some((r) => r.kind === kind)) {
        continue;
      }
      const event = buildWiredWorkflowEvent('TRAINING_ASSIGNMENT_REMINDER', {
        tenantId,
        actorUserId: null,
        relatedEntityId: row.id,
        transitionId: workflowTransitionId('reminder', `${row.id}:${kind}`),
        metadata: {
          recipientUserIds: [userId],
          message: REMINDER_TEXT[kind](row.version.title),
          targetUrl: '/work/training',
        },
      });
      let enqueued = false;
      try {
        await this.prisma.$transaction(async (tx) => {
          await tx.trainingReminder.create({
            data: { tenantId, assignmentId: row.id, kind },
          });
          enqueued = await this.notifications.enqueueWorkflowEventInTransaction(
            tx,
            event,
          );
        });
      } catch (error) {
        // Another instance wrote the same reminder first: nothing more to do.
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
