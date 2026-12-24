import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  ServiceCaseEventKind,
  ServiceCaseStatus,
  ServiceCaseVisibility,
  SlaEventType,
  SlaStatus,
  SlaTargetType,
} from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { DocumentsService } from '../documents/documents.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SlaService } from '../sla/sla.service';
import {
  buildWiredWorkflowEvent,
  workflowTransitionId,
  type WiredWorkflowEvent,
  type WiredWorkflowEventId,
} from '../workflows/workflow-registry';
import type {
  AttachmentUploadDto,
  HandlerCommentDto,
  ListCasesDto,
  QueueDto,
  SetMembersDto,
  SetStatusDto,
  UpdateQueueDto,
} from './service-cases.dto';
import {
  WEEKDAY_INDEX,
  canTransition,
  dueEscalationLevel,
  isTimeZone,
  pauseClock,
  restartClock,
  resumeClock,
  slaView,
  startClock,
  stopClock,
  noClock,
  type BusinessCalendar,
  type CaseStatus,
  type Clock,
} from './service-case-rules';

/*
 * DP-MASTER WP-13.S5. Service cases: what a submitted request becomes once someone has to act on it.
 *
 * Three audiences, three paths, and no path trusts the client for who it is or what time it is:
 *  - the requester (service-cases.read / .respond) sees their own cases, the comments meant for them and
 *    the files meant for them. An internal note, the queue's routing detail and who handled it are never
 *    in what they receive; handlers appear to them only as "the service team".
 *  - a handler (service-cases.handle) sees the cases of the queues they belong to and cases they own, and
 *    never a case they raised themselves.
 *  - a manager (service-cases.manage) shapes queues and routes, sees every case and may re-queue.
 *
 * The SLA clock reuses the sla module's policies, rules and escalation levels and mirrors into its
 * tracking rows; the clock itself is business time on the tenant's calendar (service-case-rules.ts),
 * pauses while the case waits on the requester and resumes explicitly. Notifications are written durably
 * in the same transaction as the change they announce (ADR-0035).
 */
export const SERVICE_CASES_MANAGE_KEY = 'service-cases.manage';
const MAX_ATTACHMENTS = 20;

const AUDIT = {
  OPENED: 'SERVICE_CASE_OPENED',
  ASSIGNED: 'SERVICE_CASE_ASSIGNED',
  STATUS: 'SERVICE_CASE_STATUS_CHANGED',
  COMMENTED: 'SERVICE_CASE_COMMENTED',
  ATTACHED: 'SERVICE_CASE_ATTACHMENT_ADDED',
  DOWNLOADED: 'SERVICE_CASE_ATTACHMENT_DOWNLOADED',
  REQUEUED: 'SERVICE_CASE_REQUEUED',
  ESCALATED: 'SERVICE_CASE_ESCALATED',
  BREACHED: 'SERVICE_CASE_SLA_BREACHED',
  QUEUE_SAVED: 'SERVICE_CASE_QUEUE_SAVED',
  MEMBERS_SET: 'SERVICE_CASE_QUEUE_MEMBERS_SET',
  ROUTE_SET: 'SERVICE_CASE_ROUTE_SET',
} as const;

type Db = Prisma.TransactionClient;
type PendingEvent = { event: WiredWorkflowEvent; enqueued: boolean };

const CASE_SELECT = {
  id: true,
  caseNumber: true,
  requestId: true,
  requesterUserId: true,
  queueId: true,
  ownerUserId: true,
  subject: true,
  status: true,
  slaPolicyId: true,
  workflowId: true,
  slaState: true,
  slaTargetMinutes: true,
  slaConsumedMinutes: true,
  slaRunningSince: true,
  slaDueAt: true,
  slaBreachedAt: true,
  escalationLevel: true,
  submittedAt: true,
  resolvedAt: true,
  closedAt: true,
  resolution: true,
  queue: { select: { id: true, name: true } },
} satisfies Prisma.ServiceCaseSelect;
type CaseRow = Prisma.ServiceCaseGetPayload<{ select: typeof CASE_SELECT }>;

const clockOf = (c: CaseRow): Clock => ({
  state: c.slaState,
  targetMinutes: c.slaTargetMinutes,
  consumedMinutes: c.slaConsumedMinutes,
  runningSince: c.slaRunningSince,
  dueAt: c.slaDueAt,
});

const clockData = (k: Clock) => ({
  slaState: k.state,
  slaTargetMinutes: k.targetMinutes,
  slaConsumedMinutes: k.consumedMinutes,
  slaRunningSince: k.runningSince,
  slaDueAt: k.dueAt,
});

@Injectable()
export class ServiceCasesService {
  private readonly logger = new Logger(ServiceCasesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sla: SlaService,
    private readonly documents: DocumentsService,
    private readonly notifications: NotificationsService,
  ) {}

  private notFound() {
    return new NotFoundException({
      code: 'SERVICE_CASE_NOT_FOUND',
      message: 'Not found.',
    });
  }

  private stateConflict(message = 'The case does not allow that now.') {
    return new ConflictException({
      code: 'SERVICE_CASE_STATE_CONFLICT',
      message,
    });
  }

  private isManager(user: AuthenticatedUser) {
    return user.permissionKeys.includes(SERVICE_CASES_MANAGE_KEY);
  }

  // ------------------------------------------------------------- calendar and SLA

  /** The tenant's business calendar: its default holiday calendar's zone, weekend and holidays, plus the queue's hours. */
  private async calendarFor(
    db: Pick<Db, 'holidayCalendar'>,
    tenantId: string,
    queue: { startMinute: number; endMinute: number } | null,
    at: Date,
  ): Promise<BusinessCalendar> {
    const calendar = await db.holidayCalendar.findFirst({
      where: { tenantId, isDefault: true, status: 'ACTIVE' },
      select: {
        timezone: true,
        weekendDays: true,
        holidays: {
          where: {
            isActive: true,
            status: 'ACTIVE',
            isHalfDay: false,
            holidayDate: {
              gte: new Date(at.getTime() - 400 * 86_400_000),
              lte: new Date(at.getTime() + 1100 * 86_400_000),
            },
          },
          select: { holidayDate: true },
        },
      },
    });
    return {
      timeZone:
        calendar?.timezone && isTimeZone(calendar.timezone)
          ? calendar.timezone
          : 'UTC',
      weekendDays: calendar
        ? calendar.weekendDays.map((d) => WEEKDAY_INDEX[d])
        : [0, 6],
      holidays: new Set(
        (calendar?.holidays ?? []).map((h) =>
          h.holidayDate.toISOString().slice(0, 10),
        ),
      ),
      startMinute: queue?.startMinute ?? 540,
      endMinute: queue?.endMinute ?? 1020,
    };
  }

  private async slaRule(db: Db | PrismaService, policyId: string | null) {
    if (!policyId) return null;
    return db.slaRule.findFirst({
      where: {
        slaPolicyId: policyId,
        enabled: true,
        targetType: SlaTargetType.RECORD,
        slaPolicy: { enabled: true },
      },
      orderBy: { createdAt: 'asc' },
      select: {
        durationMinutes: true,
        dueSoonOffsetMinutes: true,
        escalationLevels: {
          select: { level: true, offsetMinutes: true },
          orderBy: { level: 'asc' },
        },
      },
    });
  }

  private async mirror(
    db: Db,
    c: CaseRow,
    tenantId: string,
    event: SlaEventType,
    status: SlaStatus,
    k: Clock,
    extra: { completed?: boolean; breachedAtUtc?: Date | null } = {},
  ) {
    if (k.state === 'NONE') return;
    await this.sla.mirrorTracking(db, {
      tenantId,
      slaPolicyId: c.slaPolicyId,
      targetType: SlaTargetType.RECORD,
      targetId: c.id,
      event,
      status,
      dueAtUtc: k.dueAt,
      ...extra,
    });
  }

  // ------------------------------------------------------------- notification

  private async queueRecipients(
    db: Db | PrismaService,
    tenantId: string,
    queueId: string | null,
    leadsOnly: boolean,
    exclude: string | null,
  ) {
    if (!queueId) return [];
    const rows = await db.serviceCaseQueueMember.findMany({
      where: { tenantId, queueId },
      select: { userId: true, role: true },
    });
    const leads = rows.filter((r) => r.role === 'LEAD');
    const chosen = leadsOnly && leads.length ? leads : rows;
    return chosen.map((r) => r.userId).filter((u) => u !== exclude);
  }

  private async enqueue(
    tx: Db,
    pending: PendingEvent[],
    id: WiredWorkflowEventId,
    input: {
      tenantId: string;
      actorUserId: string | null;
      caseId: string;
      transition: string;
      discriminator: string | number;
      recipients: string[];
      message: string;
      targetUrl: string;
    },
  ) {
    if (!input.recipients.length) return;
    const event = buildWiredWorkflowEvent(id, {
      tenantId: input.tenantId,
      actorUserId: input.actorUserId,
      relatedEntityId: input.caseId,
      transitionId: workflowTransitionId(input.transition, input.discriminator),
      metadata: {
        recipientUserIds: [...new Set(input.recipients)],
        message: input.message,
        targetUrl: input.targetUrl,
      },
    });
    const enqueued = await this.notifications.enqueueWorkflowEventInTransaction(
      tx,
      event,
    );
    pending.push({ event, enqueued });
  }

  /** After the commit: let the live channels hear what the durable queue already holds. */
  private async emitAll(pending: PendingEvent[]) {
    for (const p of pending) {
      try {
        await this.notifications.emit({
          ...p.event,
          workflowEnqueued: p.enqueued,
        });
      } catch (error) {
        this.logger.warn(
          `Could not emit ${p.event.eventKey}: ${error instanceof Error ? error.message : 'unknown error'}`,
        );
      }
    }
  }

  private async logEvent(
    tx: Db,
    tenantId: string,
    caseId: string,
    kind: ServiceCaseEventKind,
    visibility: ServiceCaseVisibility,
    actorUserId: string | null,
    body: string | null = null,
    metadata: Prisma.InputJsonValue | undefined = undefined,
  ) {
    return tx.serviceCaseEvent.create({
      data: { tenantId, caseId, kind, visibility, actorUserId, body, metadata },
      select: { id: true },
    });
  }

  // ------------------------------------------------------------- opening a case

  /**
   * Called by the service catalogue inside the transaction that creates the request, so a request and
   * its case exist together or not at all. The route is the type's queue, else the default queue, else
   * none (managers see an unrouted case and place it). The SLA clock starts here when the type names a
   * policy with an enabled record rule.
   */
  async openForRequest(
    tx: Db,
    input: {
      tenantId: string;
      requestId: string;
      requesterUserId: string;
      typeId: string;
      typeName: string;
      slaPolicyId: string | null;
      workflowId: string | null;
    },
    pending: PendingEvent[],
  ) {
    const { tenantId } = input;
    const route = await tx.serviceCaseRoute.findFirst({
      where: { tenantId, typeId: input.typeId, queue: { isActive: true } },
      select: { queue: true },
    });
    const queue =
      route?.queue ??
      (await tx.serviceCaseQueue.findFirst({
        where: { tenantId, isDefault: true, isActive: true },
      }));
    const via = route ? 'TYPE_ROUTE' : queue ? 'DEFAULT_QUEUE' : 'UNROUTED';
    const now = new Date();

    // One number per tenant, issued under a lock so concurrent submissions cannot take the same one.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'service-case:' + tenantId}))`;
    const last = await tx.serviceCase.aggregate({
      where: { tenantId },
      _max: { caseNumber: true },
    });
    const caseNumber = (last._max.caseNumber ?? 0) + 1;

    const rule = await this.slaRule(tx, input.slaPolicyId);
    const cal = await this.calendarFor(tx, tenantId, queue, now);
    const clock = rule ? startClock(now, rule.durationMinutes, cal) : noClock();

    const created = await tx.serviceCase.create({
      data: {
        tenantId,
        caseNumber,
        requestId: input.requestId,
        requesterUserId: input.requesterUserId,
        queueId: queue?.id ?? null,
        subject: input.typeName,
        slaPolicyId: input.slaPolicyId,
        workflowId: input.workflowId,
        submittedAt: now,
        ...clockData(clock),
      },
      select: CASE_SELECT,
    });
    await this.logEvent(
      tx,
      tenantId,
      created.id,
      'SUBMITTED',
      'REQUESTER',
      input.requesterUserId,
    );
    await this.logEvent(
      tx,
      tenantId,
      created.id,
      'ROUTED',
      'INTERNAL',
      null,
      null,
      { via, queueId: queue?.id ?? null },
    );
    await this.mirror(
      tx,
      created,
      tenantId,
      SlaEventType.STARTED,
      SlaStatus.ON_TRACK,
      clock,
    );
    await this.audit.log(
      {
        tenantId,
        actorUserId: input.requesterUserId,
        action: AUDIT.OPENED,
        entityType: 'ServiceCase',
        entityId: created.id,
        beforeSnapshot: null,
        afterSnapshot: {
          caseNumber,
          queueId: queue?.id ?? null,
          via,
          slaPolicyId: input.slaPolicyId,
          workflowId: input.workflowId,
          slaTargetMinutes: clock.targetMinutes,
        },
      },
      tx,
    );
    await this.enqueue(tx, pending, 'SERVICE_CASE_SUBMITTED', {
      tenantId,
      actorUserId: input.requesterUserId,
      caseId: created.id,
      transition: 'submitted',
      discriminator: created.id,
      recipients: await this.queueRecipients(
        tx,
        tenantId,
        queue?.id ?? null,
        false,
        input.requesterUserId,
      ),
      message: `New case #${caseNumber}: ${input.typeName}`,
      targetUrl: '/service-cases',
    });
    return created;
  }

  /** The requester cancelled the request: the case ends with it and its clock stops. */
  async cancelForRequest(
    tx: Db,
    tenantId: string,
    requestId: string,
    actorUserId: string,
  ) {
    const c = await tx.serviceCase.findFirst({
      where: { tenantId, requestId },
      select: CASE_SELECT,
    });
    if (!c) return;
    const now = new Date();
    const cal = await this.calendarFor(
      tx,
      tenantId,
      await this.queueHours(tx, tenantId, c.queueId),
      now,
    );
    const stopped = stopClock(clockOf(c), now, cal);
    const flipped = await tx.serviceCase.updateMany({
      where: {
        id: c.id,
        tenantId,
        status: { in: ['OPEN', 'IN_PROGRESS', 'PENDING_REQUESTER'] },
      },
      data: { status: 'CANCELLED', closedAt: now, ...clockData(stopped) },
    });
    if (flipped.count !== 1) return;
    await this.logEvent(
      tx,
      tenantId,
      c.id,
      'CANCELLED',
      'REQUESTER',
      actorUserId,
    );
    await this.mirror(
      tx,
      c,
      tenantId,
      SlaEventType.CANCELLED,
      SlaStatus.NOT_APPLICABLE,
      stopped,
      { completed: true },
    );
    await this.audit.log(
      {
        tenantId,
        actorUserId,
        action: AUDIT.STATUS,
        entityType: 'ServiceCase',
        entityId: c.id,
        beforeSnapshot: { status: c.status },
        afterSnapshot: { status: 'CANCELLED' },
      },
      tx,
    );
  }

  // ------------------------------------------------------------- views

  private async names(tenantId: string, ids: (string | null)[]) {
    const unique = [...new Set(ids.filter((i): i is string => !!i))];
    if (!unique.length) return new Map<string, string>();
    const rows = await this.prisma.user.findMany({
      where: { tenantId, id: { in: unique } },
      select: { id: true, firstName: true, lastName: true },
    });
    return new Map(
      rows.map((r) => [r.id, `${r.firstName} ${r.lastName}`.trim()]),
    );
  }

  private async viewSla(tenantId: string, c: CaseRow) {
    const rule = await this.slaRule(this.prisma, c.slaPolicyId);
    const q = c.queueId
      ? await this.prisma.serviceCaseQueue.findFirst({
          where: { id: c.queueId, tenantId },
          select: { startMinute: true, endMinute: true },
        })
      : null;
    const now = new Date();
    const cal = await this.calendarFor(this.prisma, tenantId, q, now);
    return {
      state: slaView(
        clockOf(c),
        c.slaBreachedAt !== null,
        now,
        rule?.dueSoonOffsetMinutes ?? null,
        cal,
      ),
      dueAt: c.slaDueAt,
      targetMinutes: c.slaTargetMinutes,
    };
  }

  private async detail(
    user: AuthenticatedUser,
    c: CaseRow,
    forHandler: boolean,
  ) {
    const tenantId = user.tenantId;
    const [request, events, attachments, sla] = await Promise.all([
      this.prisma.serviceRequest.findFirst({
        where: { id: c.requestId, tenantId },
        select: {
          typeName: true,
          formSnapshot: true,
          answers: true,
          catalogItem: { select: { name: true } },
        },
      }),
      this.prisma.serviceCaseEvent.findMany({
        where: {
          tenantId,
          caseId: c.id,
          ...(forHandler ? {} : { visibility: 'REQUESTER' }),
        },
        select: {
          id: true,
          kind: true,
          visibility: true,
          actorUserId: true,
          body: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'asc' },
        take: 500,
      }),
      this.prisma.serviceCaseAttachment.findMany({
        where: {
          tenantId,
          caseId: c.id,
          ...(forHandler ? {} : { visibility: 'REQUESTER' }),
        },
        select: {
          id: true,
          visibility: true,
          createdAt: true,
          uploadedByUserId: true,
          document: {
            select: {
              originalFileName: true,
              mimeType: true,
              sizeInBytes: true,
            },
          },
        },
        orderBy: { createdAt: 'asc' },
      }),
      this.viewSla(tenantId, c),
    ]);
    const names = forHandler
      ? await this.names(tenantId, [
          c.requesterUserId,
          c.ownerUserId,
          ...events.map((e) => e.actorUserId),
          ...attachments.map((a) => a.uploadedByUserId),
        ])
      : new Map<string, string>();
    const live = ['OPEN', 'IN_PROGRESS', 'PENDING_REQUESTER'].includes(
      c.status,
    );
    const base = {
      id: c.id,
      caseNumber: c.caseNumber,
      subject: c.subject,
      status: c.status,
      submittedAt: c.submittedAt,
      resolvedAt: c.resolvedAt,
      closedAt: c.closedAt,
      resolution: c.resolution,
      sla,
      request: request && {
        typeName: request.typeName,
        itemName: request.catalogItem.name,
        form: request.formSnapshot,
        answers: request.answers,
      },
      attachments: attachments.map((a) => ({
        id: a.id,
        fileName: a.document.originalFileName,
        mimeType: a.document.mimeType,
        sizeInBytes: a.document.sizeInBytes,
        createdAt: a.createdAt,
        ...(forHandler
          ? {
              visibility: a.visibility,
              uploadedBy: names.get(a.uploadedByUserId) ?? null,
            }
          : {}),
      })),
    };
    if (!forHandler) {
      return {
        ...base,
        assigned: c.ownerUserId !== null,
        events: events.map((e) => ({
          id: e.id,
          kind: e.kind,
          body: e.body,
          createdAt: e.createdAt,
          // A handler is "the service team"; only the person's own words are marked as theirs.
          by: e.actorUserId === c.requesterUserId ? 'YOU' : 'SERVICE_TEAM',
        })),
        can: {
          comment: live || c.status === 'RESOLVED',
          confirm: c.status === 'RESOLVED',
          reopen: c.status === 'RESOLVED',
          attach: live,
        },
      };
    }
    return {
      ...base,
      requester: names.get(c.requesterUserId) ?? null,
      owner: c.ownerUserId
        ? { id: c.ownerUserId, name: names.get(c.ownerUserId) ?? null }
        : null,
      queue: c.queue,
      escalationLevel: c.escalationLevel,
      slaConsumedMinutes: c.slaConsumedMinutes,
      workflowId: c.workflowId,
      slaPolicyId: c.slaPolicyId,
      events: events.map((e) => ({
        id: e.id,
        kind: e.kind,
        visibility: e.visibility,
        body: e.body,
        createdAt: e.createdAt,
        by: e.actorUserId ? (names.get(e.actorUserId) ?? null) : null,
        byRequester: e.actorUserId === c.requesterUserId,
      })),
    };
  }

  private async listShape(
    tenantId: string,
    rows: CaseRow[],
    forHandler: boolean,
  ) {
    const names = forHandler
      ? await this.names(
          tenantId,
          rows.flatMap((r) => [r.requesterUserId, r.ownerUserId]),
        )
      : new Map<string, string>();
    const now = new Date();
    return Promise.all(
      rows.map(async (c) => {
        const sla = await this.viewSla(tenantId, c);
        return {
          id: c.id,
          caseNumber: c.caseNumber,
          subject: c.subject,
          status: c.status,
          submittedAt: c.submittedAt,
          sla: { state: sla.state, dueAt: sla.dueAt },
          ...(forHandler
            ? {
                requester: names.get(c.requesterUserId) ?? null,
                owner: c.ownerUserId
                  ? (names.get(c.ownerUserId) ?? null)
                  : null,
                ownedByMe: false,
                queue: c.queue,
                escalationLevel: c.escalationLevel,
              }
            : {}),
          now,
        };
      }),
    ).then((items) => items.map(({ now: _now, ...rest }) => rest));
  }

  // ------------------------------------------------------------- the requester

  private async ownCase(user: AuthenticatedUser, id: string) {
    const c = await this.prisma.serviceCase.findFirst({
      where: { id, tenantId: user.tenantId, requesterUserId: user.userId },
      select: CASE_SELECT,
    });
    if (!c) throw this.notFound();
    return c;
  }

  async mine(user: AuthenticatedUser) {
    const rows = await this.prisma.serviceCase.findMany({
      where: { tenantId: user.tenantId, requesterUserId: user.userId },
      select: CASE_SELECT,
      orderBy: { submittedAt: 'desc' },
      take: 200,
    });
    return { items: await this.listShape(user.tenantId, rows, false) };
  }

  async mineGet(user: AuthenticatedUser, id: string) {
    return this.detail(user, await this.ownCase(user, id), false);
  }

  async requesterComment(user: AuthenticatedUser, id: string, body: string) {
    const c = await this.ownCase(user, id);
    if (
      !['OPEN', 'IN_PROGRESS', 'PENDING_REQUESTER', 'RESOLVED'].includes(
        c.status,
      )
    )
      throw this.stateConflict('This case is closed.');
    const pending: PendingEvent[] = [];
    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      let next: CaseStatus | null = null;
      let clock = clockOf(c);
      if (c.status === 'PENDING_REQUESTER') {
        const q = await this.queueHours(tx, user.tenantId, c.queueId);
        const cal = await this.calendarFor(tx, user.tenantId, q, now);
        clock = resumeClock(clock, now, cal);
        const flipped = await tx.serviceCase.updateMany({
          where: {
            id: c.id,
            tenantId: user.tenantId,
            status: 'PENDING_REQUESTER',
          },
          data: { status: 'IN_PROGRESS', ...clockData(clock) },
        });
        if (flipped.count !== 1) throw this.stateConflict();
        next = 'IN_PROGRESS';
        await this.logEvent(
          tx,
          user.tenantId,
          c.id,
          'SLA_RESUMED',
          'INTERNAL',
          user.userId,
        );
        await this.logEvent(
          tx,
          user.tenantId,
          c.id,
          'STATUS_CHANGED',
          'REQUESTER',
          user.userId,
          null,
          { from: c.status, to: next },
        );
        await this.mirror(
          tx,
          c,
          user.tenantId,
          SlaEventType.RESUMED,
          SlaStatus.ON_TRACK,
          clock,
        );
      }
      await this.logEvent(
        tx,
        user.tenantId,
        c.id,
        'COMMENT',
        'REQUESTER',
        user.userId,
        body,
      );
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.COMMENTED,
          entityType: 'ServiceCase',
          entityId: c.id,
          beforeSnapshot: { status: c.status },
          afterSnapshot: { status: next ?? c.status, by: 'REQUESTER' },
        },
        tx,
      );
      await this.enqueue(tx, pending, 'SERVICE_CASE_UPDATED', {
        tenantId: user.tenantId,
        actorUserId: user.userId,
        caseId: c.id,
        transition: 'requester-comment',
        discriminator: `${c.id}:${Date.now()}`,
        recipients: c.ownerUserId
          ? [c.ownerUserId]
          : await this.queueRecipients(
              tx,
              user.tenantId,
              c.queueId,
              false,
              user.userId,
            ),
        message: `The requester replied on case #${c.caseNumber}`,
        targetUrl: '/service-cases',
      });
    });
    await this.emitAll(pending);
    return this.mineGet(user, id);
  }

  async confirm(user: AuthenticatedUser, id: string) {
    const c = await this.ownCase(user, id);
    await this.prisma.$transaction(async (tx) => {
      const flipped = await tx.serviceCase.updateMany({
        where: {
          id: c.id,
          tenantId: user.tenantId,
          requesterUserId: user.userId,
          status: 'RESOLVED',
        },
        data: { status: 'CLOSED', closedAt: new Date() },
      });
      if (flipped.count !== 1)
        throw this.stateConflict('Only a resolved case can be confirmed.');
      await this.logEvent(
        tx,
        user.tenantId,
        c.id,
        'CLOSED',
        'REQUESTER',
        user.userId,
      );
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.STATUS,
          entityType: 'ServiceCase',
          entityId: c.id,
          beforeSnapshot: { status: 'RESOLVED' },
          afterSnapshot: { status: 'CLOSED' },
        },
        tx,
      );
    });
    return this.mineGet(user, id);
  }

  async reopen(user: AuthenticatedUser, id: string, body: string | undefined) {
    const c = await this.ownCase(user, id);
    const pending: PendingEvent[] = [];
    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const q = await this.queueHours(tx, user.tenantId, c.queueId);
      const cal = await this.calendarFor(tx, user.tenantId, q, now);
      const clock = restartClock(clockOf(c), now, cal);
      const flipped = await tx.serviceCase.updateMany({
        where: {
          id: c.id,
          tenantId: user.tenantId,
          requesterUserId: user.userId,
          status: 'RESOLVED',
        },
        data: {
          status: 'IN_PROGRESS',
          resolvedAt: null,
          resolution: null,
          ...clockData(clock),
        },
      });
      if (flipped.count !== 1)
        throw this.stateConflict('Only a resolved case can be reopened.');
      await this.logEvent(
        tx,
        user.tenantId,
        c.id,
        'REOPENED',
        'REQUESTER',
        user.userId,
        body?.trim() || null,
      );
      await this.mirror(
        tx,
        c,
        user.tenantId,
        SlaEventType.RESUMED,
        SlaStatus.ON_TRACK,
        clock,
      );
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.STATUS,
          entityType: 'ServiceCase',
          entityId: c.id,
          beforeSnapshot: { status: 'RESOLVED' },
          afterSnapshot: { status: 'IN_PROGRESS', reopened: true },
        },
        tx,
      );
      await this.enqueue(tx, pending, 'SERVICE_CASE_UPDATED', {
        tenantId: user.tenantId,
        actorUserId: user.userId,
        caseId: c.id,
        transition: 'reopened',
        discriminator: `${c.id}:${Date.now()}`,
        recipients: c.ownerUserId
          ? [c.ownerUserId]
          : await this.queueRecipients(
              tx,
              user.tenantId,
              c.queueId,
              false,
              user.userId,
            ),
        message: `Case #${c.caseNumber} was reopened by the requester`,
        targetUrl: '/service-cases',
      });
    });
    await this.emitAll(pending);
    return this.mineGet(user, id);
  }

  private async queueHours(db: Db, tenantId: string, queueId: string | null) {
    if (!queueId) return null;
    return db.serviceCaseQueue.findFirst({
      where: { id: queueId, tenantId },
      select: { startMinute: true, endMinute: true },
    });
  }

  // ------------------------------------------------------------- attachments

  private async attach(
    user: AuthenticatedUser,
    c: CaseRow,
    file: Parameters<DocumentsService['storeScopedFile']>[1],
    visibility: ServiceCaseVisibility,
  ) {
    const count = await this.prisma.serviceCaseAttachment.count({
      where: { tenantId: user.tenantId, caseId: c.id },
    });
    if (count >= MAX_ATTACHMENTS) {
      throw new BadRequestException({
        code: 'SERVICE_CASE_ATTACHMENT_LIMIT',
        message: 'A case holds at most 20 files.',
      });
    }
    const stored = await this.documents.storeScopedFile(user, file, {
      segment: 'service-case',
      id: c.id,
    });
    await this.prisma.$transaction(async (tx) => {
      const event = await this.logEvent(
        tx,
        user.tenantId,
        c.id,
        'ATTACHMENT_ADDED',
        visibility,
        user.userId,
        stored.originalFileName,
      );
      await tx.serviceCaseAttachment.create({
        data: {
          tenantId: user.tenantId,
          caseId: c.id,
          documentId: stored.id,
          eventId: event.id,
          visibility,
          uploadedByUserId: user.userId,
        },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.ATTACHED,
          entityType: 'ServiceCase',
          entityId: c.id,
          beforeSnapshot: null,
          afterSnapshot: { documentId: stored.id, visibility },
        },
        tx,
      );
    });
  }

  async requesterAttach(
    user: AuthenticatedUser,
    id: string,
    file: Parameters<DocumentsService['storeScopedFile']>[1],
  ) {
    const c = await this.ownCase(user, id);
    if (!['OPEN', 'IN_PROGRESS', 'PENDING_REQUESTER'].includes(c.status))
      throw this.stateConflict('Files can be added to an open case only.');
    await this.attach(user, c, file, 'REQUESTER');
    return this.mineGet(user, id);
  }

  async requesterDownload(
    user: AuthenticatedUser,
    id: string,
    attachmentId: string,
  ) {
    const c = await this.ownCase(user, id);
    return this.download(user, c, attachmentId, false);
  }

  private async download(
    user: AuthenticatedUser,
    c: CaseRow,
    attachmentId: string,
    forHandler: boolean,
  ) {
    const a = await this.prisma.serviceCaseAttachment.findFirst({
      where: {
        id: attachmentId,
        caseId: c.id,
        tenantId: user.tenantId,
        ...(forHandler ? {} : { visibility: 'REQUESTER' }),
      },
      select: { documentId: true },
    });
    if (!a) throw this.notFound();
    return this.documents.openScopedFile(user, a.documentId);
  }

  // ------------------------------------------------------------- the handler

  /** The one definition of which cases a handler may touch: their queues' cases and the ones they own, never their own requests. */
  private async handlerWhere(
    user: AuthenticatedUser,
  ): Promise<Prisma.ServiceCaseWhereInput> {
    const base: Prisma.ServiceCaseWhereInput = {
      tenantId: user.tenantId,
      requesterUserId: { not: user.userId },
    };
    if (this.isManager(user)) return base;
    const memberships = await this.prisma.serviceCaseQueueMember.findMany({
      where: { tenantId: user.tenantId, userId: user.userId },
      select: { queueId: true },
    });
    return {
      ...base,
      OR: [
        { queueId: { in: memberships.map((m) => m.queueId) } },
        { ownerUserId: user.userId },
      ],
    };
  }

  private async handlerCase(user: AuthenticatedUser, id: string) {
    const own = await this.prisma.serviceCase.findFirst({
      where: { id, tenantId: user.tenantId, requesterUserId: user.userId },
      select: { id: true },
    });
    if (own) {
      throw new ForbiddenException({
        code: 'SERVICE_CASE_SELF_HANDLING',
        message: 'A case you raised is handled by someone else.',
      });
    }
    const c = await this.prisma.serviceCase.findFirst({
      where: { AND: [{ id }, await this.handlerWhere(user)] },
      select: CASE_SELECT,
    });
    if (!c) throw this.notFound();
    return c;
  }

  async queue(user: AuthenticatedUser, q: ListCasesDto) {
    const where: Prisma.ServiceCaseWhereInput = {
      AND: [
        await this.handlerWhere(user),
        q.status ? { status: q.status as ServiceCaseStatus } : {},
        q.queueId ? { queueId: q.queueId } : {},
      ],
    };
    const rows = await this.prisma.serviceCase.findMany({
      where,
      select: CASE_SELECT,
      orderBy: [{ submittedAt: 'desc' }],
      take: 200,
    });
    const items = (await this.listShape(user.tenantId, rows, true)).map(
      (it, i) => ({ ...it, ownedByMe: rows[i].ownerUserId === user.userId }),
    );
    return { items };
  }

  async handlerGet(user: AuthenticatedUser, id: string) {
    return this.detail(user, await this.handlerCase(user, id), true);
  }

  async claim(user: AuthenticatedUser, id: string) {
    const c = await this.handlerCase(user, id);
    if (!['OPEN', 'IN_PROGRESS', 'PENDING_REQUESTER'].includes(c.status))
      throw this.stateConflict();
    if (c.ownerUserId)
      throw this.stateConflict('Someone already owns this case.');
    await this.assertCanBeOwner(user, c.queueId, user.userId, true);
    await this.assign(user, c, user.userId);
    return this.handlerGet(user, id);
  }

  async assignTo(user: AuthenticatedUser, id: string, userId: string) {
    const c = await this.handlerCase(user, id);
    if (!['OPEN', 'IN_PROGRESS', 'PENDING_REQUESTER'].includes(c.status))
      throw this.stateConflict();
    await this.assertCanBeOwner(user, c.queueId, userId, false);
    await this.assign(user, c, userId);
    return this.handlerGet(user, id);
  }

  /** An owner is a member of the case's queue, and never the person who raised it. */
  private async assertCanBeOwner(
    user: AuthenticatedUser,
    queueId: string | null,
    ownerId: string,
    selfClaim: boolean,
  ) {
    const asManager = this.isManager(user) && selfClaim;
    const member = queueId
      ? await this.prisma.serviceCaseQueueMember.findFirst({
          where: { tenantId: user.tenantId, queueId, userId: ownerId },
          select: { id: true },
        })
      : null;
    if (!member && !asManager) {
      throw new BadRequestException({
        code: 'SERVICE_CASE_QUEUE_INVALID',
        message: 'The owner must be in the case queue.',
      });
    }
  }

  private async assign(user: AuthenticatedUser, c: CaseRow, ownerId: string) {
    if (ownerId === c.requesterUserId) {
      throw new ForbiddenException({
        code: 'SERVICE_CASE_SELF_HANDLING',
        message: 'A case you raised is handled by someone else.',
      });
    }
    const pending: PendingEvent[] = [];
    await this.prisma.$transaction(async (tx) => {
      const nextStatus: ServiceCaseStatus =
        c.status === 'OPEN' ? 'IN_PROGRESS' : c.status;
      const flipped = await tx.serviceCase.updateMany({
        where: {
          id: c.id,
          tenantId: user.tenantId,
          status: c.status,
          ownerUserId: c.ownerUserId,
        },
        data: { ownerUserId: ownerId, status: nextStatus },
      });
      if (flipped.count !== 1) throw this.stateConflict();
      await this.logEvent(
        tx,
        user.tenantId,
        c.id,
        'ASSIGNED',
        'REQUESTER',
        user.userId,
        null,
        { ownerUserId: ownerId },
      );
      if (nextStatus !== c.status) {
        await this.logEvent(
          tx,
          user.tenantId,
          c.id,
          'STATUS_CHANGED',
          'REQUESTER',
          user.userId,
          null,
          { from: c.status, to: nextStatus },
        );
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.ASSIGNED,
          entityType: 'ServiceCase',
          entityId: c.id,
          beforeSnapshot: { ownerUserId: c.ownerUserId, status: c.status },
          afterSnapshot: { ownerUserId: ownerId, status: nextStatus },
        },
        tx,
      );
      if (ownerId !== user.userId) {
        await this.enqueue(tx, pending, 'SERVICE_CASE_SUBMITTED', {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          caseId: c.id,
          transition: 'assigned',
          discriminator: `${c.id}:${ownerId}:${Date.now()}`,
          recipients: [ownerId],
          message: `Case #${c.caseNumber} was assigned to you`,
          targetUrl: '/service-cases',
        });
      }
    });
    await this.emitAll(pending);
  }

  async setStatus(user: AuthenticatedUser, id: string, dto: SetStatusDto) {
    const c = await this.handlerCase(user, id);
    const to = dto.status as CaseStatus;
    if (!canTransition(c.status as CaseStatus, to)) throw this.stateConflict();
    if (to === 'RESOLVED' && !dto.resolution?.trim()) {
      throw new BadRequestException({
        code: 'SERVICE_CASE_RESOLUTION_REQUIRED',
        message: 'Say how the case was resolved.',
      });
    }
    const pending: PendingEvent[] = [];
    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const q = await this.queueHours(tx, user.tenantId, c.queueId);
      const cal = await this.calendarFor(tx, user.tenantId, q, now);
      let clock = clockOf(c);
      let slaEvent: SlaEventType | null = null;
      let slaKind: ServiceCaseEventKind | null = null;
      let slaStatus: SlaStatus = SlaStatus.ON_TRACK;
      if (to === 'PENDING_REQUESTER') {
        clock = pauseClock(clock, now, cal);
        slaEvent = SlaEventType.PAUSED;
        slaKind = 'SLA_PAUSED';
        slaStatus = SlaStatus.PAUSED;
      } else if (c.status === 'PENDING_REQUESTER' && to === 'IN_PROGRESS') {
        clock = resumeClock(clock, now, cal);
        slaEvent = SlaEventType.RESUMED;
        slaKind = 'SLA_RESUMED';
      } else if (to === 'RESOLVED') {
        clock = stopClock(clock, now, cal);
        slaEvent = SlaEventType.COMPLETED;
        slaStatus = SlaStatus.NOT_APPLICABLE;
      } else if (c.status === 'RESOLVED' && to === 'IN_PROGRESS') {
        clock = restartClock(clock, now, cal);
        slaEvent = SlaEventType.RESUMED;
        slaKind = 'SLA_RESUMED';
      }
      const flipped = await tx.serviceCase.updateMany({
        where: { id: c.id, tenantId: user.tenantId, status: c.status },
        data: {
          status: to,
          ownerUserId: c.ownerUserId ?? user.userId,
          ...(to === 'RESOLVED'
            ? { resolvedAt: now, resolution: dto.resolution!.trim() }
            : {}),
          ...clockData(clock),
        },
      });
      if (flipped.count !== 1) throw this.stateConflict();
      await this.logEvent(
        tx,
        user.tenantId,
        c.id,
        to === 'RESOLVED' ? 'RESOLVED' : 'STATUS_CHANGED',
        'REQUESTER',
        user.userId,
        to === 'RESOLVED' ? dto.resolution!.trim() : null,
        { from: c.status, to },
      );
      if (slaKind) {
        await this.logEvent(
          tx,
          user.tenantId,
          c.id,
          slaKind,
          'INTERNAL',
          user.userId,
        );
      }
      if (slaEvent) {
        await this.mirror(tx, c, user.tenantId, slaEvent, slaStatus, clock, {
          completed: to === 'RESOLVED',
        });
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.STATUS,
          entityType: 'ServiceCase',
          entityId: c.id,
          beforeSnapshot: { status: c.status, slaState: c.slaState },
          afterSnapshot: { status: to, slaState: clock.state },
        },
        tx,
      );
      const message =
        to === 'RESOLVED'
          ? `Case #${c.caseNumber} was resolved`
          : to === 'PENDING_REQUESTER'
            ? `Case #${c.caseNumber} needs your reply`
            : `Case #${c.caseNumber} is being worked on`;
      await this.enqueue(tx, pending, 'SERVICE_CASE_UPDATED', {
        tenantId: user.tenantId,
        actorUserId: user.userId,
        caseId: c.id,
        transition: `status-${to.toLowerCase()}`,
        discriminator: `${c.id}:${Date.now()}`,
        recipients: [c.requesterUserId],
        message,
        targetUrl: '/service-cases',
      });
    });
    await this.emitAll(pending);
    return this.handlerGet(user, id);
  }

  async handlerComment(
    user: AuthenticatedUser,
    id: string,
    dto: HandlerCommentDto,
  ) {
    const c = await this.handlerCase(user, id);
    if (['CLOSED', 'CANCELLED'].includes(c.status))
      throw this.stateConflict('This case is closed.');
    const internal = dto.internal === true;
    const pending: PendingEvent[] = [];
    await this.prisma.$transaction(async (tx) => {
      await this.logEvent(
        tx,
        user.tenantId,
        c.id,
        'COMMENT',
        internal ? 'INTERNAL' : 'REQUESTER',
        user.userId,
        dto.body,
      );
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.COMMENTED,
          entityType: 'ServiceCase',
          entityId: c.id,
          beforeSnapshot: null,
          afterSnapshot: { internal, by: 'HANDLER' },
        },
        tx,
      );
      if (!internal) {
        await this.enqueue(tx, pending, 'SERVICE_CASE_UPDATED', {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          caseId: c.id,
          transition: 'comment',
          discriminator: `${c.id}:${Date.now()}`,
          recipients: [c.requesterUserId],
          message: `There is a reply on case #${c.caseNumber}`,
          targetUrl: '/service-cases',
        });
      }
    });
    await this.emitAll(pending);
    return this.handlerGet(user, id);
  }

  async handlerAttach(
    user: AuthenticatedUser,
    id: string,
    file: Parameters<DocumentsService['storeScopedFile']>[1],
    dto: AttachmentUploadDto,
  ) {
    const c = await this.handlerCase(user, id);
    if (['CLOSED', 'CANCELLED'].includes(c.status))
      throw this.stateConflict('This case is closed.');
    await this.attach(user, c, file, dto.visibility ?? 'INTERNAL');
    return this.handlerGet(user, id);
  }

  async handlerDownload(
    user: AuthenticatedUser,
    id: string,
    attachmentId: string,
  ) {
    const c = await this.handlerCase(user, id);
    return this.download(user, c, attachmentId, true);
  }

  // ------------------------------------------------------------- managers

  async manageCases(user: AuthenticatedUser, q: ListCasesDto) {
    const rows = await this.prisma.serviceCase.findMany({
      where: {
        tenantId: user.tenantId,
        ...(q.status ? { status: q.status as ServiceCaseStatus } : {}),
        ...(q.queueId ? { queueId: q.queueId } : {}),
      },
      select: CASE_SELECT,
      orderBy: { submittedAt: 'desc' },
      take: 200,
    });
    return { items: await this.listShape(user.tenantId, rows, true) };
  }

  async requeue(user: AuthenticatedUser, id: string, queueId: string) {
    const c = await this.prisma.serviceCase.findFirst({
      where: { id, tenantId: user.tenantId },
      select: CASE_SELECT,
    });
    if (!c) throw this.notFound();
    if (c.requesterUserId === user.userId) {
      throw new ForbiddenException({
        code: 'SERVICE_CASE_SELF_HANDLING',
        message: 'A case you raised is handled by someone else.',
      });
    }
    const queue = await this.prisma.serviceCaseQueue.findFirst({
      where: { id: queueId, tenantId: user.tenantId, isActive: true },
      select: { id: true, startMinute: true, endMinute: true },
    });
    if (!queue) {
      throw new BadRequestException({
        code: 'SERVICE_CASE_QUEUE_INVALID',
        message: 'The queue does not exist.',
      });
    }
    if (!['OPEN', 'IN_PROGRESS', 'PENDING_REQUESTER'].includes(c.status))
      throw this.stateConflict();
    const pending: PendingEvent[] = [];
    await this.prisma.$transaction(async (tx) => {
      const flipped = await tx.serviceCase.updateMany({
        where: { id: c.id, tenantId: user.tenantId, status: c.status },
        data: {
          queueId: queue.id,
          ownerUserId: null,
          status: c.status === 'IN_PROGRESS' ? 'OPEN' : c.status,
        },
      });
      if (flipped.count !== 1) throw this.stateConflict();
      await this.logEvent(
        tx,
        user.tenantId,
        c.id,
        'ROUTED',
        'INTERNAL',
        user.userId,
        null,
        {
          via: 'MANAGER',
          from: c.queueId,
          queueId: queue.id,
        },
      );
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.REQUEUED,
          entityType: 'ServiceCase',
          entityId: c.id,
          beforeSnapshot: { queueId: c.queueId, ownerUserId: c.ownerUserId },
          afterSnapshot: { queueId: queue.id, ownerUserId: null },
        },
        tx,
      );
      await this.enqueue(tx, pending, 'SERVICE_CASE_SUBMITTED', {
        tenantId: user.tenantId,
        actorUserId: user.userId,
        caseId: c.id,
        transition: 'requeued',
        discriminator: `${c.id}:${queue.id}:${Date.now()}`,
        recipients: await this.queueRecipients(
          tx,
          user.tenantId,
          queue.id,
          false,
          c.requesterUserId,
        ),
        message: `Case #${c.caseNumber} was moved to your queue`,
        targetUrl: '/service-cases',
      });
    });
    await this.emitAll(pending);
    return this.handlerGetAny(user, id);
  }

  private async handlerGetAny(user: AuthenticatedUser, id: string) {
    const c = await this.prisma.serviceCase.findFirst({
      where: { id, tenantId: user.tenantId },
      select: CASE_SELECT,
    });
    if (!c) throw this.notFound();
    return this.detail(user, c, true);
  }

  async queues(user: AuthenticatedUser) {
    const rows = await this.prisma.serviceCaseQueue.findMany({
      where: { tenantId: user.tenantId },
      select: {
        id: true,
        name: true,
        description: true,
        isDefault: true,
        isActive: true,
        startMinute: true,
        endMinute: true,
        members: { select: { userId: true, role: true } },
        routes: { select: { typeId: true } },
        _count: { select: { cases: true } },
      },
      orderBy: { name: 'asc' },
      take: 200,
    });
    const names = await this.names(
      user.tenantId,
      rows.flatMap((r) => r.members.map((m) => m.userId)),
    );
    return {
      items: rows.map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description,
        isDefault: r.isDefault,
        isActive: r.isActive,
        startMinute: r.startMinute,
        endMinute: r.endMinute,
        caseCount: r._count.cases,
        typeIds: r.routes.map((x) => x.typeId),
        members: r.members.map((m) => ({
          userId: m.userId,
          name: names.get(m.userId) ?? null,
          role: m.role,
        })),
      })),
    };
  }

  async options(user: AuthenticatedUser) {
    const [types, people] = await Promise.all([
      this.prisma.serviceRequestType.findMany({
        where: { tenantId: user.tenantId },
        select: {
          id: true,
          name: true,
          catalogItem: { select: { name: true } },
        },
        orderBy: { name: 'asc' },
        take: 500,
      }),
      this.prisma.user.findMany({
        where: { tenantId: user.tenantId, status: 'ACTIVE' },
        select: { id: true, firstName: true, lastName: true },
        orderBy: { firstName: 'asc' },
        take: 500,
      }),
    ]);
    const routes = await this.prisma.serviceCaseRoute.findMany({
      where: { tenantId: user.tenantId },
      select: { typeId: true, queueId: true },
    });
    const routeOf = new Map(routes.map((r) => [r.typeId, r.queueId]));
    return {
      types: types.map((t) => ({
        id: t.id,
        name: `${t.catalogItem.name} / ${t.name}`,
        queueId: routeOf.get(t.id) ?? null,
      })),
      people: people.map((p) => ({
        id: p.id,
        name: `${p.firstName} ${p.lastName}`.trim(),
      })),
    };
  }

  private async saveQueue(
    user: AuthenticatedUser,
    id: string | null,
    dto: QueueDto | UpdateQueueDto,
  ) {
    const start = dto.startMinute;
    const end = dto.endMinute;
    if (start !== undefined && end !== undefined && end <= start) {
      throw new BadRequestException({
        code: 'SERVICE_CASE_QUEUE_INVALID',
        message: 'The working day must end after it starts.',
      });
    }
    const result = await this.prisma.$transaction(async (tx) => {
      const before = id
        ? await tx.serviceCaseQueue.findFirst({
            where: { id, tenantId: user.tenantId },
          })
        : null;
      if (id && !before) throw this.notFound();
      const finalStart = start ?? before?.startMinute ?? 540;
      const finalEnd = end ?? before?.endMinute ?? 1020;
      if (finalEnd <= finalStart) {
        throw new BadRequestException({
          code: 'SERVICE_CASE_QUEUE_INVALID',
          message: 'The working day must end after it starts.',
        });
      }
      if (dto.isDefault) {
        await tx.serviceCaseQueue.updateMany({
          where: {
            tenantId: user.tenantId,
            isDefault: true,
            ...(id ? { id: { not: id } } : {}),
          },
          data: { isDefault: false },
        });
      }
      try {
        const data = {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description || null }
            : {}),
          ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          startMinute: finalStart,
          endMinute: finalEnd,
          updatedById: user.userId,
        };
        const row = id
          ? await tx.serviceCaseQueue.update({ where: { id }, data })
          : await tx.serviceCaseQueue.create({
              data: {
                ...data,
                name: (dto as QueueDto).name,
                tenantId: user.tenantId,
                createdById: user.userId,
              },
            });
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.QUEUE_SAVED,
            entityType: 'ServiceCaseQueue',
            entityId: row.id,
            beforeSnapshot: before
              ? {
                  name: before.name,
                  isActive: before.isActive,
                  isDefault: before.isDefault,
                }
              : null,
            afterSnapshot: {
              name: row.name,
              isActive: row.isActive,
              isDefault: row.isDefault,
            },
          },
          tx,
        );
        return row.id;
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          throw new ConflictException({
            code: 'SERVICE_CASE_NAME_TAKEN',
            message: 'Another queue already has that name.',
          });
        }
        throw error;
      }
    });
    return { id: result };
  }

  createQueue(user: AuthenticatedUser, dto: QueueDto) {
    return this.saveQueue(user, null, dto);
  }

  updateQueue(user: AuthenticatedUser, id: string, dto: UpdateQueueDto) {
    return this.saveQueue(user, id, dto);
  }

  async setMembers(user: AuthenticatedUser, id: string, dto: SetMembersDto) {
    const queue = await this.prisma.serviceCaseQueue.findFirst({
      where: { id, tenantId: user.tenantId },
      select: { id: true },
    });
    if (!queue) throw this.notFound();
    const ids = [...new Set(dto.members.map((m) => m.userId))];
    if (ids.length !== dto.members.length) {
      throw new BadRequestException({
        code: 'SERVICE_CASE_QUEUE_INVALID',
        message: 'A person appears twice.',
      });
    }
    const found = await this.prisma.user.count({
      where: { tenantId: user.tenantId, id: { in: ids } },
    });
    if (found !== ids.length) {
      throw new BadRequestException({
        code: 'SERVICE_CASE_QUEUE_INVALID',
        message: 'Someone in the list is not part of this organisation.',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.serviceCaseQueueMember.findMany({
        where: { tenantId: user.tenantId, queueId: id },
        select: { userId: true, role: true },
      });
      await tx.serviceCaseQueueMember.deleteMany({
        where: { tenantId: user.tenantId, queueId: id },
      });
      if (dto.members.length) {
        await tx.serviceCaseQueueMember.createMany({
          data: dto.members.map((m) => ({
            tenantId: user.tenantId,
            queueId: id,
            userId: m.userId,
            role: m.role,
          })),
        });
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.MEMBERS_SET,
          entityType: 'ServiceCaseQueue',
          entityId: id,
          beforeSnapshot: { members: before },
          afterSnapshot: {
            members: dto.members.map((m) => ({
              userId: m.userId,
              role: m.role,
            })),
          },
        },
        tx,
      );
    });
    return this.queues(user);
  }

  async setRoute(
    user: AuthenticatedUser,
    typeId: string,
    queueId: string | null,
  ) {
    const type = await this.prisma.serviceRequestType.findFirst({
      where: { id: typeId, tenantId: user.tenantId },
      select: { id: true },
    });
    if (!type) throw this.notFound();
    if (queueId) {
      const queue = await this.prisma.serviceCaseQueue.findFirst({
        where: { id: queueId, tenantId: user.tenantId },
        select: { id: true },
      });
      if (!queue) {
        throw new BadRequestException({
          code: 'SERVICE_CASE_QUEUE_INVALID',
          message: 'The queue does not exist.',
        });
      }
    }
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.serviceCaseRoute.findFirst({
        where: { tenantId: user.tenantId, typeId },
        select: { queueId: true },
      });
      await tx.serviceCaseRoute.deleteMany({
        where: { tenantId: user.tenantId, typeId },
      });
      if (queueId) {
        await tx.serviceCaseRoute.create({
          data: {
            tenantId: user.tenantId,
            typeId,
            queueId,
            createdById: user.userId,
          },
        });
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.ROUTE_SET,
          entityType: 'ServiceRequestType',
          entityId: typeId,
          beforeSnapshot: { queueId: before?.queueId ?? null },
          afterSnapshot: { queueId },
        },
        tx,
      );
    });
    return this.options(user);
  }

  // ------------------------------------------------------------- the SLA sweep

  /**
   * Find the running clocks whose time has come. The breach and each escalation level are claimed with
   * a conditional update, so two instances or two passes act once; the notification is written in the
   * claiming transaction. `now` is the server's clock; a caller cannot move it.
   */
  async sweepSla(now: Date = new Date()) {
    const running = await this.prisma.serviceCase.findMany({
      where: { slaState: 'RUNNING', status: { in: ['OPEN', 'IN_PROGRESS'] } },
      select: { ...CASE_SELECT, tenantId: true },
      take: 500,
    });
    let breached = 0;
    let escalated = 0;
    for (const c of running) {
      const { tenantId } = c;
      const rule = await this.slaRule(this.prisma, c.slaPolicyId);
      const q = await this.queueHours(this.prisma, tenantId, c.queueId);
      const cal = await this.calendarFor(this.prisma, tenantId, q, now);
      const clock = clockOf(c);
      if (
        !c.slaBreachedAt &&
        c.slaDueAt &&
        now.getTime() >= c.slaDueAt.getTime()
      ) {
        const pending: PendingEvent[] = [];
        const did = await this.prisma.$transaction(async (tx) => {
          const claim = await tx.serviceCase.updateMany({
            where: {
              id: c.id,
              tenantId,
              slaBreachedAt: null,
              slaState: 'RUNNING',
            },
            data: { slaBreachedAt: now },
          });
          if (claim.count !== 1) return false;
          await this.logEvent(
            tx,
            tenantId,
            c.id,
            'SLA_BREACHED',
            'INTERNAL',
            null,
          );
          await this.mirror(
            tx,
            c,
            tenantId,
            SlaEventType.BREACHED,
            SlaStatus.BREACHED,
            clock,
            { breachedAtUtc: now },
          );
          await this.audit.log(
            {
              tenantId,
              actorUserId: null,
              action: AUDIT.BREACHED,
              entityType: 'ServiceCase',
              entityId: c.id,
              beforeSnapshot: { slaBreachedAt: null },
              afterSnapshot: { slaBreachedAt: now },
            },
            tx,
          );
          return true;
        });
        if (did) breached += 1;
        await this.emitAll(pending);
      }
      const level = dueEscalationLevel(
        clock,
        now,
        cal,
        rule?.escalationLevels ?? [],
      );
      if (level > c.escalationLevel) {
        const pending: PendingEvent[] = [];
        const did = await this.prisma.$transaction(async (tx) => {
          const claim = await tx.serviceCase.updateMany({
            where: {
              id: c.id,
              tenantId,
              escalationLevel: { lt: level },
              slaState: 'RUNNING',
            },
            data: { escalationLevel: level },
          });
          if (claim.count !== 1) return false;
          await this.logEvent(
            tx,
            tenantId,
            c.id,
            'ESCALATED',
            'INTERNAL',
            null,
            null,
            { level },
          );
          await this.mirror(
            tx,
            c,
            tenantId,
            SlaEventType.ESCALATED,
            SlaStatus.ESCALATED,
            clock,
          );
          await this.audit.log(
            {
              tenantId,
              actorUserId: null,
              action: AUDIT.ESCALATED,
              entityType: 'ServiceCase',
              entityId: c.id,
              beforeSnapshot: { escalationLevel: c.escalationLevel },
              afterSnapshot: { escalationLevel: level },
            },
            tx,
          );
          await this.enqueue(tx, pending, 'SERVICE_CASE_ESCALATED', {
            tenantId,
            actorUserId: null,
            caseId: c.id,
            transition: 'escalated',
            discriminator: `${c.id}:${level}`,
            recipients: await this.queueRecipients(
              tx,
              tenantId,
              c.queueId,
              true,
              c.requesterUserId,
            ),
            message: `Case #${c.caseNumber} is past its service level (level ${level})`,
            targetUrl: '/service-cases',
          });
          return true;
        });
        if (did) escalated += 1;
        await this.emitAll(pending);
      }
    }
    return { checked: running.length, breached, escalated };
  }
}
