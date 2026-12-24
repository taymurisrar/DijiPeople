import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  SecurityAccessLevel,
  SecurityPrivilege,
  WorkBlockerCause,
  WorkIncidentActionKind,
  WorkIncidentActionStatus,
  WorkIncidentKind,
  WorkIncidentSeverity,
  WorkIncidentStatus,
  WorkServiceFeedbackStatus,
} from '@prisma/client';
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  employeeScopeWhere,
  isTenantWide,
} from '../../common/security/employee-scope';
import { resolveEffectiveAccessLevel } from '../../common/security/rbac-query-scope';
import { AuditService } from '../audit/audit.service';
import type {
  ActionNoteDto,
  AssignInvestigatorDto,
  CloseIncidentDto,
  CreateIncidentActionDto,
  ListIncidentActionsDto,
  ListIncidentsDto,
  ListServiceFeedbackDto,
  RecordInvestigationDto,
  RecordServiceFeedbackDto,
  ReportIncidentDto,
  UpdateIncidentActionDto,
  VersionedReasonDto,
} from './dto/work-incident.dto';
import {
  canTransitionAction,
  incidentCloseBlockers,
  isActionOverdue,
  isSelfVerification,
  managerMayVoid,
  startOfUtcDay,
} from './work-incident-rules';

/*
 * DP-MASTER WP-37.S2. Operational incident and hazard records, access-scoped
 * investigations, corrective/preventive actions (CAPA) with verification and closure,
 * and service feedback.
 *
 * Protecting reporting is the point of the design, not an afterthought:
 *   - Any employee may report. There is no delete: a report is WITHDRAWN by its reporter
 *     (while it is still only reported) or VOIDED by a manager with a reason, and a
 *     manager may void only a not-yet-investigated LOW or MEDIUM report. Both are audited
 *     and stay visible to the reporter.
 *   - The reporter is named only to the assigned investigator and managers, and never when
 *     the report is anonymous. A plain reader sees the report without a name.
 *   - Findings and root cause are visible to the assigned investigator and managers only.
 *   - No figure here ranks or scores a person, and a report is never counted against its
 *     reporter or their team.
 *
 * Integrity: the owner of an action completes it; someone ELSE verifies it; closure needs
 * an evidence note; a closed incident or action changes only through an audited reopen.
 * Every transition is compare-and-set on `version`. Every query filters tenantId from the
 * caller; a record outside the caller's reach is a 404, never a 403.
 */
const AUDIT = {
  REPORTED: 'WORK_INCIDENT_REPORTED',
  WITHDRAWN: 'WORK_INCIDENT_WITHDRAWN',
  VOIDED: 'WORK_INCIDENT_VOIDED',
  INVESTIGATOR_ASSIGNED: 'WORK_INCIDENT_INVESTIGATOR_ASSIGNED',
  INVESTIGATION_RECORDED: 'WORK_INCIDENT_INVESTIGATION_RECORDED',
  CLOSED: 'WORK_INCIDENT_CLOSED',
  REOPENED: 'WORK_INCIDENT_REOPENED',
  ACTION_CREATED: 'WORK_INCIDENT_ACTION_CREATED',
  ACTION_UPDATED: 'WORK_INCIDENT_ACTION_UPDATED',
  ACTION_COMPLETED: 'WORK_INCIDENT_ACTION_COMPLETED',
  ACTION_VERIFIED: 'WORK_INCIDENT_ACTION_VERIFIED',
  ACTION_CLOSED: 'WORK_INCIDENT_ACTION_CLOSED',
  ACTION_CANCELLED: 'WORK_INCIDENT_ACTION_CANCELLED',
  ACTION_REOPENED: 'WORK_INCIDENT_ACTION_REOPENED',
  FEEDBACK_RECORDED: 'WORK_SERVICE_FEEDBACK_RECORDED',
  FEEDBACK_ACKNOWLEDGED: 'WORK_SERVICE_FEEDBACK_ACKNOWLEDGED',
} as const;

const DEFAULT_PAGE_SIZE = 25;
const SCOPE_ID_CAP = 20_000;

const INCIDENT_SELECT = {
  id: true,
  kind: true,
  severity: true,
  title: true,
  description: true,
  occurredAt: true,
  locationId: true,
  workItemId: true,
  assetId: true,
  downtimeEventId: true,
  reporterEmployeeId: true,
  anonymous: true,
  status: true,
  investigatorEmployeeId: true,
  investigatorAssignedAt: true,
  findings: true,
  rootCause: true,
  rootCauseClass: true,
  closedAt: true,
  closureNote: true,
  reopenCount: true,
  voidedAt: true,
  voidReason: true,
  voidedByReporter: true,
  version: true,
  createdAt: true,
} satisfies Prisma.WorkIncidentSelect;

const ACTION_SELECT = {
  id: true,
  incidentId: true,
  kind: true,
  title: true,
  description: true,
  ownerEmployeeId: true,
  dueDate: true,
  status: true,
  completedAt: true,
  completedById: true,
  completionNote: true,
  verifiedAt: true,
  verifiedById: true,
  verificationNote: true,
  closedAt: true,
  closureNote: true,
  cancelReason: true,
  reopenCount: true,
  version: true,
  createdAt: true,
} satisfies Prisma.WorkIncidentActionSelect;

const FEEDBACK_SELECT = {
  id: true,
  rating: true,
  category: true,
  comment: true,
  workItemId: true,
  incidentId: true,
  recordedByEmployeeId: true,
  anonymous: true,
  status: true,
  acknowledgedAt: true,
  acknowledgeNote: true,
  version: true,
  createdAt: true,
} satisfies Prisma.WorkServiceFeedbackSelect;

type IncidentRow = Prisma.WorkIncidentGetPayload<{
  select: typeof INCIDENT_SELECT;
}>;
type ActionRow = Prisma.WorkIncidentActionGetPayload<{
  select: typeof ACTION_SELECT;
}>;
type FeedbackRow = Prisma.WorkServiceFeedbackGetPayload<{
  select: typeof FEEDBACK_SELECT;
}>;

/** What the caller is, for the purpose of deciding what they may see of one record. */
type Viewer = { selfId: string | null; manage: boolean };

function problem(code: string, message: string): never {
  throw new BadRequestException({ code, message });
}
function conflict(code: string, message: string): never {
  throw new ConflictException({ code, message });
}
function changed(): never {
  conflict(
    'WORK_INCIDENT_CHANGED',
    'This record was changed by someone else, or is no longer in that state. Reload and try again.',
  );
}

@Injectable()
export class WorkIncidentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /* ---------- who is asking ---------- */

  private async selfEmployeeId(user: AuthenticatedUser) {
    const row = await this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, userId: user.userId, isDeleted: false },
      select: { id: true },
    });
    return row?.id ?? null;
  }

  private async requireSelf(user: AuthenticatedUser) {
    const id = await this.selfEmployeeId(user);
    if (!id) {
      throw new ForbiddenException({
        code: 'WORK_INCIDENT_NO_EMPLOYEE',
        message: 'Only an employee can do this.',
      });
    }
    return id;
  }

  private isManager(user: AuthenticatedUser) {
    return (
      resolveEffectiveAccessLevel(
        user,
        ENTITY_KEYS.WORK_INCIDENTS,
        SecurityPrivilege.MANAGE,
      ) !== SecurityAccessLevel.NONE
    );
  }

  private async viewer(user: AuthenticatedUser): Promise<Viewer> {
    return {
      selfId: await this.selfEmployeeId(user),
      manage: this.isManager(user),
    };
  }

  /** Employees the caller may see by their access level on employees. */
  private async reachableEmployeeIds(
    user: AuthenticatedUser,
    ids?: string[],
  ): Promise<{ all: boolean; ids: string[] }> {
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    if (scope === null) return { all: false, ids: [] };
    if (isTenantWide(scope) && !ids) return { all: true, ids: [] };
    const rows = await this.prisma.employee.findMany({
      where: {
        AND: [
          {
            tenantId: user.tenantId,
            isDeleted: false,
            ...(ids ? { id: { in: ids } } : {}),
          },
          scope,
        ],
      },
      select: { id: true },
      take: SCOPE_ID_CAP,
    });
    return { all: false, ids: rows.map((r) => r.id) };
  }

  private async assertEmployee(user: AuthenticatedUser, id: string) {
    const reach = await this.reachableEmployeeIds(user, [id]);
    if (!reach.ids.includes(id)) {
      problem('WORK_INCIDENT_EMPLOYEE_INVALID', 'That person was not found.');
    }
  }

  private async names(tenantId: string, ids: (string | null)[]) {
    const wanted = [...new Set(ids.filter((x): x is string => !!x))];
    if (!wanted.length) return new Map<string, string>();
    const rows = await this.prisma.employee.findMany({
      where: { tenantId, id: { in: wanted } },
      select: { id: true, firstName: true, lastName: true },
    });
    return new Map(
      rows.map((r) => [r.id, `${r.firstName} ${r.lastName}`.trim()]),
    );
  }

  /**
   * Which incidents the caller may see at all. Own reports and incidents assigned to them
   * always; for managers every anonymous report; for anyone with employee reach, the
   * non-anonymous reports of the people they reach. An anonymous report is never scoped by
   * its reporter, because that would tell the reporter's manager it was them.
   */
  private async visibleWhere(
    user: AuthenticatedUser,
    viewer: Viewer,
  ): Promise<Prisma.WorkIncidentWhereInput> {
    const or: Prisma.WorkIncidentWhereInput[] = [];
    if (viewer.selfId) {
      or.push({ reporterEmployeeId: viewer.selfId });
      or.push({ investigatorEmployeeId: viewer.selfId });
    }
    if (viewer.manage) or.push({ anonymous: true });
    const reach = await this.reachableEmployeeIds(user);
    if (reach.all) or.push({ anonymous: false });
    else if (reach.ids.length) {
      or.push({ anonymous: false, reporterEmployeeId: { in: reach.ids } });
    }
    return { tenantId: user.tenantId, OR: or.length ? or : [{ id: '' }] };
  }

  private async loadVisible(user: AuthenticatedUser, id: string) {
    const viewer = await this.viewer(user);
    const row = await this.prisma.workIncident.findFirst({
      where: { AND: [{ id }, await this.visibleWhere(user, viewer)] },
      select: INCIDENT_SELECT,
    });
    if (!row) throw new NotFoundException('Incident was not found.');
    return { row, viewer };
  }

  private async loadAction(
    user: AuthenticatedUser,
    incidentId: string,
    actionId: string,
  ) {
    const row = await this.prisma.workIncidentAction.findFirst({
      where: { id: actionId, incidentId, tenantId: user.tenantId },
      select: ACTION_SELECT,
    });
    if (!row) throw new NotFoundException('Action was not found.');
    return row;
  }

  /** A manager, or the assigned investigator; anyone else gets a 404. */
  private assertWorksIncident(row: IncidentRow, viewer: Viewer) {
    const investigator =
      !!viewer.selfId && row.investigatorEmployeeId === viewer.selfId;
    if (!investigator && !viewer.manage) {
      throw new NotFoundException('Incident was not found.');
    }
  }

  private assertManager(viewer: Viewer) {
    if (!viewer.manage) throw new NotFoundException('Incident was not found.');
  }

  /* ---------- presentation ---------- */

  private snapshot(row: IncidentRow) {
    // The audit row of an anonymous report must not carry who made it.
    const { reporterEmployeeId, ...rest } = row;
    return row.anonymous ? rest : { ...rest, reporterEmployeeId };
  }

  private async presentIncidents(
    user: AuthenticatedUser,
    viewer: Viewer,
    rows: IncidentRow[],
    withActions: boolean,
  ) {
    const investigates = (r: IncidentRow) =>
      viewer.manage ||
      (!!viewer.selfId && r.investigatorEmployeeId === viewer.selfId);
    const isReporter = (r: IncidentRow) =>
      !!viewer.selfId && r.reporterEmployeeId === viewer.selfId;
    const actions = rows.length
      ? await this.prisma.workIncidentAction.findMany({
          where: {
            tenantId: user.tenantId,
            incidentId: { in: rows.map((r) => r.id) },
          },
          select: ACTION_SELECT,
          orderBy: { createdAt: 'asc' },
        })
      : [];
    const byIncident = new Map<string, ActionRow[]>();
    for (const a of actions) {
      byIncident.set(a.incidentId, [
        ...(byIncident.get(a.incidentId) ?? []),
        a,
      ]);
    }
    const nameOf = await this.names(user.tenantId, [
      ...rows.flatMap((r) => [
        isReporter(r) || (!r.anonymous && investigates(r))
          ? r.reporterEmployeeId
          : null,
        investigates(r) ? r.investigatorEmployeeId : null,
      ]),
      ...(withActions ? actions.map((a) => a.ownerEmployeeId) : []),
    ]);
    const now = new Date();
    return rows.map((r) => {
      const full = investigates(r);
      const reporterVisible = isReporter(r) || (!r.anonymous && full);
      const acts = byIncident.get(r.id) ?? [];
      return {
        id: r.id,
        kind: r.kind,
        severity: r.severity,
        title: r.title,
        description: r.description,
        occurredAt: r.occurredAt,
        locationId: r.locationId,
        workItemId: r.workItemId,
        assetId: r.assetId,
        downtimeEventId: r.downtimeEventId,
        anonymous: r.anonymous,
        status: r.status,
        reporter: reporterVisible
          ? {
              employeeId: r.reporterEmployeeId,
              name: nameOf.get(r.reporterEmployeeId) ?? null,
            }
          : null,
        reporterHidden: !reporterVisible,
        isOwnReport: isReporter(r),
        investigator:
          full && r.investigatorEmployeeId
            ? {
                employeeId: r.investigatorEmployeeId,
                name: nameOf.get(r.investigatorEmployeeId) ?? null,
              }
            : null,
        hasInvestigator: !!r.investigatorEmployeeId,
        investigationRestricted: !full,
        findings: full ? r.findings : null,
        rootCause: full ? r.rootCause : null,
        rootCauseClass: full ? r.rootCauseClass : null,
        closedAt: r.closedAt,
        closureNote: full || isReporter(r) ? r.closureNote : null,
        reopenCount: r.reopenCount,
        voidedAt: r.voidedAt,
        voidReason: r.voidReason,
        voidedByReporter: r.voidedByReporter,
        version: r.version,
        createdAt: r.createdAt,
        actionCount: acts.length,
        openActionCount: acts.filter(
          (a) => a.status !== 'CLOSED' && a.status !== 'CANCELLED',
        ).length,
        overdueActionCount: acts.filter((a) =>
          isActionOverdue(a.status, a.dueDate, now),
        ).length,
        ...(withActions
          ? {
              actions: acts.map((a) =>
                this.presentAction(a, full, nameOf, now),
              ),
            }
          : {}),
      };
    });
  }

  private presentAction(
    a: ActionRow,
    detailed: boolean,
    nameOf: Map<string, string>,
    now: Date,
  ) {
    return {
      id: a.id,
      incidentId: a.incidentId,
      kind: a.kind,
      title: a.title,
      status: a.status,
      dueDate: a.dueDate,
      overdue: isActionOverdue(a.status, a.dueDate, now),
      awaitingVerification: a.status === 'COMPLETED',
      reopenCount: a.reopenCount,
      version: a.version,
      createdAt: a.createdAt,
      closedAt: a.closedAt,
      // The people and the notes belong to the investigation; a plain reader sees that an
      // action exists, what it is and when it is due.
      description: detailed ? a.description : null,
      owner: detailed
        ? {
            employeeId: a.ownerEmployeeId,
            name: nameOf.get(a.ownerEmployeeId) ?? null,
          }
        : null,
      completedAt: detailed ? a.completedAt : null,
      completionNote: detailed ? a.completionNote : null,
      verifiedAt: detailed ? a.verifiedAt : null,
      verificationNote: detailed ? a.verificationNote : null,
      closureNote: detailed ? a.closureNote : null,
      cancelReason: detailed ? a.cancelReason : null,
    };
  }

  private async presentOneAction(user: AuthenticatedUser, row: ActionRow) {
    const nameOf = await this.names(user.tenantId, [row.ownerEmployeeId]);
    return this.presentAction(row, true, nameOf, new Date());
  }

  private paging(q: { page?: number; pageSize?: number }) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? DEFAULT_PAGE_SIZE;
    return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
  }

  /* ---------- linked records ---------- */

  private async assertLinks(
    user: AuthenticatedUser,
    dto: {
      locationId?: string;
      workItemId?: string;
      assetId?: string;
      downtimeEventId?: string;
    },
  ) {
    const tenantId = user.tenantId;
    const found = async (
      id: string | undefined,
      find: (id: string) => Promise<unknown>,
      message: string,
    ) => {
      if (id && !(await find(id)))
        problem('WORK_INCIDENT_LINK_INVALID', message);
    };
    await found(
      dto.locationId,
      (id) =>
        this.prisma.location.findFirst({
          where: { id, tenantId },
          select: { id: true },
        }),
      'Site not found.',
    );
    await found(
      dto.workItemId,
      (id) =>
        this.prisma.workItem.findFirst({
          where: { id, tenantId },
          select: { id: true },
        }),
      'Work item not found.',
    );
    await found(
      dto.assetId,
      (id) =>
        this.prisma.workAsset.findFirst({
          where: { id, tenantId },
          select: { id: true },
        }),
      'Asset not found.',
    );
    await found(
      dto.downtimeEventId,
      (id) =>
        this.prisma.workDowntimeEvent.findFirst({
          where: { id, tenantId },
          select: { id: true },
        }),
      'Downtime event not found.',
    );
  }

  /* ---------- reporting ---------- */

  async report(user: AuthenticatedUser, dto: ReportIncidentDto) {
    const selfId = await this.requireSelf(user);
    const occurredAt = new Date(dto.occurredAt);
    if (occurredAt.getTime() > Date.now() + 5 * 60_000) {
      problem(
        'WORK_INCIDENT_TIME_INVALID',
        'An incident cannot have happened in the future.',
      );
    }
    await this.assertLinks(user, dto);
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.workIncident.create({
        data: {
          tenantId: user.tenantId,
          kind: dto.kind as WorkIncidentKind,
          severity: dto.severity as WorkIncidentSeverity,
          title: dto.title.trim(),
          description: dto.description.trim(),
          occurredAt,
          locationId: dto.locationId ?? null,
          workItemId: dto.workItemId ?? null,
          assetId: dto.assetId ?? null,
          downtimeEventId: dto.downtimeEventId ?? null,
          reporterEmployeeId: selfId,
          anonymous: dto.anonymous === true,
        },
        select: INCIDENT_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          // An anonymous report must not name its reporter in the audit trail either.
          actorUserId: created.anonymous ? null : user.userId,
          action: AUDIT.REPORTED,
          entityType: 'WorkIncident',
          entityId: created.id,
          afterSnapshot: this.snapshot(created),
        },
        tx,
      );
      return (
        await this.presentIncidents(
          user,
          { selfId, manage: false },
          [created],
          false,
        )
      )[0];
    });
  }

  async mine(user: AuthenticatedUser, q: ListIncidentsDto) {
    const selfId = await this.requireSelf(user);
    const where: Prisma.WorkIncidentWhereInput = {
      tenantId: user.tenantId,
      reporterEmployeeId: selfId,
      ...(q.status ? { status: q.status as WorkIncidentStatus } : {}),
    };
    const { page, pageSize, skip, take } = this.paging(q);
    const [rows, total] = await Promise.all([
      this.prisma.workIncident.findMany({
        where,
        select: INCIDENT_SELECT,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.workIncident.count({ where }),
    ]);
    // The reporter is only ever a reporter here, whatever else their roles allow.
    const items = await this.presentIncidents(
      user,
      { selfId, manage: false },
      rows,
      false,
    );
    return { items, meta: { page, pageSize, total } };
  }

  /** The reporter's own view of one report: status, outcome and reason, nothing else. */
  async findMine(user: AuthenticatedUser, id: string) {
    const selfId = await this.requireSelf(user);
    const row = await this.prisma.workIncident.findFirst({
      where: { id, tenantId: user.tenantId, reporterEmployeeId: selfId },
      select: INCIDENT_SELECT,
    });
    if (!row) throw new NotFoundException('Incident was not found.');
    return (
      await this.presentIncidents(user, { selfId, manage: false }, [row], false)
    )[0];
  }

  async withdraw(user: AuthenticatedUser, id: string, dto: VersionedReasonDto) {
    const selfId = await this.requireSelf(user);
    const row = await this.prisma.workIncident.findFirst({
      where: { id, tenantId: user.tenantId, reporterEmployeeId: selfId },
      select: INCIDENT_SELECT,
    });
    if (!row) throw new NotFoundException('Incident was not found.');
    if (row.status !== WorkIncidentStatus.REPORTED) {
      conflict(
        'WORK_INCIDENT_NOT_WITHDRAWABLE',
        'Only a report nobody has started investigating can be withdrawn.',
      );
    }
    return this.voidRow(user, row, dto, true, { selfId, manage: false });
  }

  async voidIncident(
    user: AuthenticatedUser,
    id: string,
    dto: VersionedReasonDto,
  ) {
    const { row, viewer } = await this.loadVisible(user, id);
    this.assertManager(viewer);
    if (!managerMayVoid(row.status, row.severity)) {
      throw new ForbiddenException({
        code: 'WORK_INCIDENT_VOID_NOT_ALLOWED',
        message:
          'A manager can void only a LOW or MEDIUM report that nobody has started investigating. Only the reporter can withdraw any other.',
      });
    }
    return this.voidRow(user, row, dto, false, viewer);
  }

  private async voidRow(
    user: AuthenticatedUser,
    row: IncidentRow,
    dto: VersionedReasonDto,
    byReporter: boolean,
    viewer: Viewer,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const res = await tx.workIncident.updateMany({
        where: {
          id: row.id,
          tenantId: user.tenantId,
          version: dto.version ?? row.version,
          status: WorkIncidentStatus.REPORTED,
        },
        data: {
          status: WorkIncidentStatus.VOIDED,
          voidedAt: new Date(),
          voidedById: user.userId,
          voidReason: dto.reason.trim(),
          voidedByReporter: byReporter,
          version: { increment: 1 },
        },
      });
      if (res.count !== 1) changed();
      const after = await tx.workIncident.findFirstOrThrow({
        where: { id: row.id, tenantId: user.tenantId },
        select: INCIDENT_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: row.anonymous && byReporter ? null : user.userId,
          action: byReporter ? AUDIT.WITHDRAWN : AUDIT.VOIDED,
          entityType: 'WorkIncident',
          entityId: row.id,
          beforeSnapshot: this.snapshot(row),
          afterSnapshot: this.snapshot(after),
        },
        tx,
      );
      return (await this.presentIncidents(user, viewer, [after], false))[0];
    });
  }

  /* ---------- reading ---------- */

  async list(user: AuthenticatedUser, q: ListIncidentsDto) {
    const viewer = await this.viewer(user);
    const where: Prisma.WorkIncidentWhereInput = {
      AND: [
        await this.visibleWhere(user, viewer),
        {
          ...(q.status ? { status: q.status as WorkIncidentStatus } : {}),
          ...(q.severity
            ? { severity: q.severity as WorkIncidentSeverity }
            : {}),
          ...(q.kind ? { kind: q.kind as WorkIncidentKind } : {}),
          ...(q.assetId ? { assetId: q.assetId } : {}),
          ...(q.workItemId ? { workItemId: q.workItemId } : {}),
        },
      ],
    };
    const { page, pageSize, skip, take } = this.paging(q);
    const [rows, total] = await Promise.all([
      this.prisma.workIncident.findMany({
        where,
        select: INCIDENT_SELECT,
        orderBy: [{ occurredAt: 'desc' }, { id: 'asc' }],
        skip,
        take,
      }),
      this.prisma.workIncident.count({ where }),
    ]);
    return {
      items: await this.presentIncidents(user, viewer, rows, false),
      meta: { page, pageSize, total },
    };
  }

  async findOne(user: AuthenticatedUser, id: string) {
    const { row, viewer } = await this.loadVisible(user, id);
    return (await this.presentIncidents(user, viewer, [row], true))[0];
  }

  async summary(user: AuthenticatedUser) {
    const viewer = await this.viewer(user);
    const visible = await this.visibleWhere(user, viewer);
    const actionBase: Prisma.WorkIncidentActionWhereInput = {
      tenantId: user.tenantId,
      incident: visible,
    };
    const [byStatus, bySeverity, overdue, awaiting] = await Promise.all([
      this.prisma.workIncident.groupBy({
        by: ['status'],
        where: visible,
        _count: { _all: true },
      }),
      this.prisma.workIncident.groupBy({
        by: ['severity'],
        where: {
          AND: [visible, { status: { in: ['REPORTED', 'INVESTIGATING'] } }],
        },
        _count: { _all: true },
      }),
      this.prisma.workIncidentAction.count({
        where: {
          ...actionBase,
          status: WorkIncidentActionStatus.OPEN,
          dueDate: { lt: startOfUtcDay(new Date()) },
        },
      }),
      this.prisma.workIncidentAction.count({
        where: { ...actionBase, status: WorkIncidentActionStatus.COMPLETED },
      }),
    ]);
    return {
      byStatus: Object.fromEntries(
        byStatus.map((r) => [r.status, r._count._all]),
      ),
      openBySeverity: Object.fromEntries(
        bySeverity.map((r) => [r.severity, r._count._all]),
      ),
      overdueActions: overdue,
      actionsAwaitingVerification: awaiting,
    };
  }

  /* ---------- investigation ---------- */

  async assignInvestigator(
    user: AuthenticatedUser,
    id: string,
    dto: AssignInvestigatorDto,
  ) {
    const { row, viewer } = await this.loadVisible(user, id);
    this.assertManager(viewer);
    if (
      row.status !== WorkIncidentStatus.REPORTED &&
      row.status !== WorkIncidentStatus.INVESTIGATING
    ) {
      conflict(
        'WORK_INCIDENT_NOT_ASSIGNABLE',
        'Only an open report can be given an investigator.',
      );
    }
    await this.assertEmployee(user, dto.employeeId);
    // Telling a manager "that is the reporter" about an anonymous report would name them.
    if (!row.anonymous && dto.employeeId === row.reporterEmployeeId) {
      conflict(
        'WORK_INCIDENT_INVESTIGATOR_IS_REPORTER',
        'A reporter cannot investigate their own report.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const res = await tx.workIncident.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          version: dto.version ?? row.version,
          status: { in: ['REPORTED', 'INVESTIGATING'] },
        },
        data: {
          status: WorkIncidentStatus.INVESTIGATING,
          investigatorEmployeeId: dto.employeeId,
          investigatorAssignedAt: new Date(),
          investigatorAssignedById: user.userId,
          version: { increment: 1 },
        },
      });
      if (res.count !== 1) changed();
      const after = await tx.workIncident.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: INCIDENT_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.INVESTIGATOR_ASSIGNED,
          entityType: 'WorkIncident',
          entityId: id,
          beforeSnapshot: this.snapshot(row),
          afterSnapshot: this.snapshot(after),
        },
        tx,
      );
      return (await this.presentIncidents(user, viewer, [after], false))[0];
    });
  }

  /** Only the assigned investigator writes findings; a manager reassigns, never rewrites. */
  async recordInvestigation(
    user: AuthenticatedUser,
    id: string,
    dto: RecordInvestigationDto,
  ) {
    const { row, viewer } = await this.loadVisible(user, id);
    if (!viewer.selfId || row.investigatorEmployeeId !== viewer.selfId) {
      // Not the investigator: indistinguishable from a record they cannot reach.
      throw new NotFoundException('Incident was not found.');
    }
    if (row.status !== WorkIncidentStatus.INVESTIGATING) {
      conflict(
        'WORK_INCIDENT_NOT_INVESTIGATING',
        'Findings can be recorded only while the incident is under investigation.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const res = await tx.workIncident.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          version: dto.version ?? row.version,
          status: WorkIncidentStatus.INVESTIGATING,
        },
        data: {
          ...(dto.findings !== undefined ? { findings: dto.findings } : {}),
          ...(dto.rootCause !== undefined ? { rootCause: dto.rootCause } : {}),
          ...(dto.rootCauseClass
            ? { rootCauseClass: dto.rootCauseClass as WorkBlockerCause }
            : {}),
          version: { increment: 1 },
        },
      });
      if (res.count !== 1) changed();
      const after = await tx.workIncident.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: INCIDENT_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.INVESTIGATION_RECORDED,
          entityType: 'WorkIncident',
          entityId: id,
          beforeSnapshot: this.snapshot(row),
          afterSnapshot: this.snapshot(after),
        },
        tx,
      );
      return (await this.presentIncidents(user, viewer, [after], true))[0];
    });
  }

  async close(user: AuthenticatedUser, id: string, dto: CloseIncidentDto) {
    const { row, viewer } = await this.loadVisible(user, id);
    this.assertManager(viewer);
    if (row.status !== WorkIncidentStatus.INVESTIGATING) {
      conflict(
        'WORK_INCIDENT_NOT_INVESTIGATING',
        'Only an incident under investigation can be closed.',
      );
    }
    const actions = await this.prisma.workIncidentAction.findMany({
      where: { tenantId: user.tenantId, incidentId: id },
      select: { status: true },
    });
    const blockers = incidentCloseBlockers({
      hasFindings: !!row.findings?.trim(),
      hasRootCause: !!row.rootCause?.trim(),
      actionStatuses: actions.map((a) => a.status),
      noActionJustification: dto.noActionJustification,
    });
    if (blockers.length) {
      conflict(
        'WORK_INCIDENT_NOT_CLOSABLE',
        `This incident cannot be closed yet: ${blockers.join(', ')}.`,
      );
    }
    const justification = dto.noActionJustification?.trim();
    return this.prisma.$transaction(async (tx) => {
      const res = await tx.workIncident.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          version: dto.version ?? row.version,
          status: WorkIncidentStatus.INVESTIGATING,
        },
        data: {
          status: WorkIncidentStatus.CLOSED,
          closedAt: new Date(),
          closedById: user.userId,
          closureNote: justification
            ? `${dto.closureNote.trim()}\n\nNo action: ${justification}`
            : dto.closureNote.trim(),
          version: { increment: 1 },
        },
      });
      if (res.count !== 1) changed();
      const after = await tx.workIncident.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: INCIDENT_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.CLOSED,
          entityType: 'WorkIncident',
          entityId: id,
          beforeSnapshot: this.snapshot(row),
          afterSnapshot: this.snapshot(after),
        },
        tx,
      );
      return (await this.presentIncidents(user, viewer, [after], true))[0];
    });
  }

  async reopen(user: AuthenticatedUser, id: string, dto: VersionedReasonDto) {
    const { row, viewer } = await this.loadVisible(user, id);
    this.assertManager(viewer);
    if (row.status !== WorkIncidentStatus.CLOSED) {
      conflict(
        'WORK_INCIDENT_NOT_CLOSED',
        'Only a closed incident can be reopened.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const res = await tx.workIncident.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          version: dto.version ?? row.version,
          status: WorkIncidentStatus.CLOSED,
        },
        data: {
          status: WorkIncidentStatus.INVESTIGATING,
          closedAt: null,
          closedById: null,
          reopenCount: { increment: 1 },
          version: { increment: 1 },
        },
      });
      if (res.count !== 1) changed();
      const after = await tx.workIncident.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: INCIDENT_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.REOPENED,
          entityType: 'WorkIncident',
          entityId: id,
          beforeSnapshot: this.snapshot(row),
          afterSnapshot: {
            ...this.snapshot(after),
            reopenReason: dto.reason.trim(),
          },
        },
        tx,
      );
      return (await this.presentIncidents(user, viewer, [after], true))[0];
    });
  }

  /* ---------- corrective and preventive actions ---------- */

  async createAction(
    user: AuthenticatedUser,
    id: string,
    dto: CreateIncidentActionDto,
  ) {
    const { row, viewer } = await this.loadVisible(user, id);
    this.assertWorksIncident(row, viewer);
    if (row.status !== WorkIncidentStatus.INVESTIGATING) {
      conflict(
        'WORK_INCIDENT_NOT_INVESTIGATING',
        'Actions can be raised only while the incident is under investigation.',
      );
    }
    const dueDate = new Date(dto.dueDate);
    if (dueDate.getTime() < startOfUtcDay(new Date()).getTime()) {
      problem(
        'WORK_INCIDENT_ACTION_DUE_INVALID',
        'The due date cannot be in the past.',
      );
    }
    await this.assertEmployee(user, dto.ownerEmployeeId);
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.workIncidentAction.create({
        data: {
          tenantId: user.tenantId,
          incidentId: id,
          kind: dto.kind as WorkIncidentActionKind,
          title: dto.title.trim(),
          description: dto.description?.trim() || null,
          ownerEmployeeId: dto.ownerEmployeeId,
          dueDate,
          createdById: user.userId,
        },
        select: ACTION_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.ACTION_CREATED,
          entityType: 'WorkIncidentAction',
          entityId: created.id,
          afterSnapshot: { ...created },
        },
        tx,
      );
      return this.presentOneAction(user, created);
    });
  }

  /** Editable only while OPEN, by the investigator or a manager. */
  async updateAction(
    user: AuthenticatedUser,
    id: string,
    actionId: string,
    dto: UpdateIncidentActionDto,
  ) {
    const { row, viewer } = await this.loadVisible(user, id);
    this.assertWorksIncident(row, viewer);
    const action = await this.loadAction(user, id, actionId);
    if (
      row.status !== WorkIncidentStatus.INVESTIGATING ||
      action.status !== WorkIncidentActionStatus.OPEN
    ) {
      conflict(
        'WORK_INCIDENT_ACTION_LOCKED',
        'Only an open action on an incident under investigation can be edited.',
      );
    }
    if (dto.ownerEmployeeId) {
      await this.assertEmployee(user, dto.ownerEmployeeId);
    }
    if (
      dto.dueDate &&
      new Date(dto.dueDate).getTime() < startOfUtcDay(new Date()).getTime()
    ) {
      problem(
        'WORK_INCIDENT_ACTION_DUE_INVALID',
        'The due date cannot be in the past.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const res = await tx.workIncidentAction.updateMany({
        where: {
          id: actionId,
          tenantId: user.tenantId,
          version: dto.version ?? action.version,
          status: WorkIncidentActionStatus.OPEN,
        },
        data: {
          ...(dto.title ? { title: dto.title.trim() } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description.trim() || null }
            : {}),
          ...(dto.ownerEmployeeId
            ? { ownerEmployeeId: dto.ownerEmployeeId }
            : {}),
          ...(dto.dueDate ? { dueDate: new Date(dto.dueDate) } : {}),
          version: { increment: 1 },
        },
      });
      if (res.count !== 1) changed();
      const after = await tx.workIncidentAction.findFirstOrThrow({
        where: { id: actionId, tenantId: user.tenantId },
        select: ACTION_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.ACTION_UPDATED,
          entityType: 'WorkIncidentAction',
          entityId: actionId,
          beforeSnapshot: { ...action },
          afterSnapshot: { ...after },
        },
        tx,
      );
      return this.presentOneAction(user, after);
    });
  }

  /** Every transition of an action is one compare-and-set plus one audit row. */
  private async moveAction(
    user: AuthenticatedUser,
    action: ActionRow,
    to: WorkIncidentActionStatus,
    data: Prisma.WorkIncidentActionUncheckedUpdateManyInput,
    auditAction: string,
    version: number | undefined,
    extra: Record<string, unknown> = {},
  ) {
    if (!canTransitionAction(action.status, to)) {
      conflict(
        'WORK_INCIDENT_ACTION_TRANSITION',
        `An action that is ${action.status} cannot become ${to}.`,
      );
    }
    const after = await this.prisma.$transaction(async (tx) => {
      const res = await tx.workIncidentAction.updateMany({
        where: {
          id: action.id,
          tenantId: user.tenantId,
          version: version ?? action.version,
          status: action.status,
        },
        data: { ...data, status: to, version: { increment: 1 } },
      });
      if (res.count !== 1) changed();
      const row = await tx.workIncidentAction.findFirstOrThrow({
        where: { id: action.id, tenantId: user.tenantId },
        select: ACTION_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: auditAction,
          entityType: 'WorkIncidentAction',
          entityId: action.id,
          beforeSnapshot: { ...action },
          afterSnapshot: { ...row, ...extra },
        },
        tx,
      );
      return row;
    });
    return this.presentOneAction(user, after);
  }

  /** Actions are evidence of an investigation; once it is closed or voided they are locked. */
  private async assertInvestigating(
    user: AuthenticatedUser,
    incidentId: string,
  ) {
    const incident = await this.prisma.workIncident.findFirst({
      where: { id: incidentId, tenantId: user.tenantId },
      select: { status: true },
    });
    if (incident?.status !== WorkIncidentStatus.INVESTIGATING) {
      conflict(
        'WORK_INCIDENT_NOT_INVESTIGATING',
        'The incident is not under investigation, so its actions are locked.',
      );
    }
  }

  /** The owner, and only the owner, completes their action. Anyone else gets a 404. */
  async completeAction(
    user: AuthenticatedUser,
    actionId: string,
    dto: ActionNoteDto,
  ) {
    const selfId = await this.requireSelf(user);
    const action = await this.prisma.workIncidentAction.findFirst({
      where: { id: actionId, tenantId: user.tenantId, ownerEmployeeId: selfId },
      select: ACTION_SELECT,
    });
    if (!action) throw new NotFoundException('Action was not found.');
    await this.assertInvestigating(user, action.incidentId);
    return this.moveAction(
      user,
      action,
      WorkIncidentActionStatus.COMPLETED,
      {
        completedAt: new Date(),
        completedById: user.userId,
        completionNote: dto.note.trim(),
      },
      AUDIT.ACTION_COMPLETED,
      dto.version,
    );
  }

  async myActions(user: AuthenticatedUser, q: ListIncidentActionsDto) {
    const selfId = await this.requireSelf(user);
    const where: Prisma.WorkIncidentActionWhereInput = {
      tenantId: user.tenantId,
      ownerEmployeeId: selfId,
      ...(q.status ? { status: q.status as WorkIncidentActionStatus } : {}),
    };
    const { page, pageSize, skip, take } = this.paging(q);
    const [rows, total] = await Promise.all([
      this.prisma.workIncidentAction.findMany({
        where,
        select: ACTION_SELECT,
        orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
        skip,
        take,
      }),
      this.prisma.workIncidentAction.count({ where }),
    ]);
    const now = new Date();
    const nameOf = new Map<string, string>();
    return {
      items: rows.map((r) => this.presentAction(r, true, nameOf, now)),
      meta: { page, pageSize, total },
    };
  }

  async listActions(user: AuthenticatedUser, q: ListIncidentActionsDto) {
    const viewer = await this.viewer(user);
    const now = new Date();
    const where: Prisma.WorkIncidentActionWhereInput = {
      tenantId: user.tenantId,
      incident: await this.visibleWhere(user, viewer),
      ...(q.status ? { status: q.status as WorkIncidentActionStatus } : {}),
      ...(q.incidentId ? { incidentId: q.incidentId } : {}),
      ...(q.overdue
        ? {
            status: WorkIncidentActionStatus.OPEN,
            dueDate: { lt: startOfUtcDay(now) },
          }
        : {}),
    };
    const { page, pageSize, skip, take } = this.paging(q);
    const [rows, total] = await Promise.all([
      this.prisma.workIncidentAction.findMany({
        where,
        select: {
          ...ACTION_SELECT,
          incident: {
            select: {
              title: true,
              severity: true,
              investigatorEmployeeId: true,
            },
          },
        },
        orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
        skip,
        take,
      }),
      this.prisma.workIncidentAction.count({ where }),
    ]);
    const nameOf = await this.names(
      user.tenantId,
      rows.map((r) => r.ownerEmployeeId),
    );
    return {
      items: rows.map(({ incident, ...a }) => {
        const detailed =
          viewer.manage ||
          (!!viewer.selfId &&
            incident.investigatorEmployeeId === viewer.selfId);
        return {
          ...this.presentAction(a, detailed, nameOf, now),
          incidentTitle: incident.title,
          incidentSeverity: incident.severity,
        };
      }),
      meta: { page, pageSize, total },
    };
  }

  async verifyAction(
    user: AuthenticatedUser,
    id: string,
    actionId: string,
    dto: ActionNoteDto,
  ) {
    const { viewer } = await this.loadVisible(user, id);
    this.assertManager(viewer);
    const action = await this.loadAction(user, id, actionId);
    await this.assertInvestigating(user, id);
    const owner = await this.prisma.employee.findFirst({
      where: { id: action.ownerEmployeeId, tenantId: user.tenantId },
      select: { userId: true },
    });
    if (
      isSelfVerification(
        owner?.userId ?? null,
        action.completedById,
        user.userId,
      )
    ) {
      throw new ForbiddenException({
        code: 'WORK_INCIDENT_SELF_VERIFICATION',
        message: 'An action must be verified by someone other than its owner.',
      });
    }
    return this.moveAction(
      user,
      action,
      WorkIncidentActionStatus.VERIFIED,
      {
        verifiedAt: new Date(),
        verifiedById: user.userId,
        verificationNote: dto.note.trim(),
      },
      AUDIT.ACTION_VERIFIED,
      dto.version,
    );
  }

  async closeAction(
    user: AuthenticatedUser,
    id: string,
    actionId: string,
    dto: ActionNoteDto,
  ) {
    const { viewer } = await this.loadVisible(user, id);
    this.assertManager(viewer);
    const action = await this.loadAction(user, id, actionId);
    await this.assertInvestigating(user, id);
    return this.moveAction(
      user,
      action,
      WorkIncidentActionStatus.CLOSED,
      {
        closedAt: new Date(),
        closedById: user.userId,
        closureNote: dto.note.trim(),
      },
      AUDIT.ACTION_CLOSED,
      dto.version,
    );
  }

  async cancelAction(
    user: AuthenticatedUser,
    id: string,
    actionId: string,
    dto: VersionedReasonDto,
  ) {
    const { viewer } = await this.loadVisible(user, id);
    this.assertManager(viewer);
    const action = await this.loadAction(user, id, actionId);
    await this.assertInvestigating(user, id);
    return this.moveAction(
      user,
      action,
      WorkIncidentActionStatus.CANCELLED,
      { cancelReason: dto.reason.trim() },
      AUDIT.ACTION_CANCELLED,
      dto.version,
    );
  }

  /** The audited way back: also how a failed verification sends work to its owner again. */
  async reopenAction(
    user: AuthenticatedUser,
    id: string,
    actionId: string,
    dto: VersionedReasonDto,
  ) {
    const { viewer } = await this.loadVisible(user, id);
    this.assertManager(viewer);
    const action = await this.loadAction(user, id, actionId);
    await this.assertInvestigating(user, id);
    return this.moveAction(
      user,
      action,
      WorkIncidentActionStatus.OPEN,
      {
        completedAt: null,
        completedById: null,
        completionNote: null,
        verifiedAt: null,
        verifiedById: null,
        verificationNote: null,
        closedAt: null,
        closedById: null,
        closureNote: null,
        reopenCount: { increment: 1 },
      },
      AUDIT.ACTION_REOPENED,
      dto.version,
      { reopenReason: dto.reason.trim() },
    );
  }

  /* ---------- service feedback ---------- */

  async recordFeedback(user: AuthenticatedUser, dto: RecordServiceFeedbackDto) {
    const selfId = await this.requireSelf(user);
    await this.assertLinks(user, { workItemId: dto.workItemId });
    if (dto.incidentId) {
      const viewer = await this.viewer(user);
      const hit = await this.prisma.workIncident.findFirst({
        where: {
          AND: [{ id: dto.incidentId }, await this.visibleWhere(user, viewer)],
        },
        select: { id: true },
      });
      if (!hit) problem('WORK_INCIDENT_LINK_INVALID', 'Incident not found.');
    }
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.workServiceFeedback.create({
        data: {
          tenantId: user.tenantId,
          rating: dto.rating,
          category: dto.category?.trim() || null,
          comment: dto.comment.trim(),
          workItemId: dto.workItemId ?? null,
          incidentId: dto.incidentId ?? null,
          recordedByEmployeeId: selfId,
          anonymous: dto.anonymous === true,
        },
        select: FEEDBACK_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: created.anonymous ? null : user.userId,
          action: AUDIT.FEEDBACK_RECORDED,
          entityType: 'WorkServiceFeedback',
          entityId: created.id,
          afterSnapshot: this.feedbackSnapshot(created),
        },
        tx,
      );
      return (
        await this.presentFeedback(user, { selfId, manage: false }, [created])
      )[0];
    });
  }

  private feedbackSnapshot(row: FeedbackRow) {
    const { recordedByEmployeeId, ...rest } = row;
    return row.anonymous ? rest : { ...rest, recordedByEmployeeId };
  }

  private async visibleFeedbackWhere(
    user: AuthenticatedUser,
    viewer: Viewer,
  ): Promise<Prisma.WorkServiceFeedbackWhereInput> {
    const or: Prisma.WorkServiceFeedbackWhereInput[] = [];
    if (viewer.selfId) or.push({ recordedByEmployeeId: viewer.selfId });
    if (viewer.manage) or.push({ anonymous: true });
    const reach = await this.reachableEmployeeIds(user);
    if (reach.all) or.push({ anonymous: false });
    else if (reach.ids.length) {
      or.push({ anonymous: false, recordedByEmployeeId: { in: reach.ids } });
    }
    return { tenantId: user.tenantId, OR: or.length ? or : [{ id: '' }] };
  }

  private async presentFeedback(
    user: AuthenticatedUser,
    viewer: Viewer,
    rows: FeedbackRow[],
  ) {
    const named = (r: FeedbackRow) =>
      (!!viewer.selfId && r.recordedByEmployeeId === viewer.selfId) ||
      (viewer.manage && !r.anonymous);
    const nameOf = await this.names(
      user.tenantId,
      rows.filter(named).map((r) => r.recordedByEmployeeId),
    );
    return rows.map((r) => ({
      id: r.id,
      rating: r.rating,
      category: r.category,
      comment: r.comment,
      workItemId: r.workItemId,
      incidentId: r.incidentId,
      anonymous: r.anonymous,
      status: r.status,
      acknowledgedAt: r.acknowledgedAt,
      acknowledgeNote: r.acknowledgeNote,
      version: r.version,
      createdAt: r.createdAt,
      recordedBy: named(r)
        ? {
            employeeId: r.recordedByEmployeeId,
            name: nameOf.get(r.recordedByEmployeeId) ?? null,
          }
        : null,
    }));
  }

  async listFeedback(user: AuthenticatedUser, q: ListServiceFeedbackDto) {
    const viewer = await this.viewer(user);
    const where: Prisma.WorkServiceFeedbackWhereInput = {
      AND: [
        await this.visibleFeedbackWhere(user, viewer),
        {
          ...(q.status
            ? { status: q.status as WorkServiceFeedbackStatus }
            : {}),
          ...(q.workItemId ? { workItemId: q.workItemId } : {}),
        },
      ],
    };
    const { page, pageSize, skip, take } = this.paging(q);
    const [rows, total, agg] = await Promise.all([
      this.prisma.workServiceFeedback.findMany({
        where,
        select: FEEDBACK_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip,
        take,
      }),
      this.prisma.workServiceFeedback.count({ where }),
      this.prisma.workServiceFeedback.aggregate({
        where,
        _avg: { rating: true },
      }),
    ]);
    return {
      items: await this.presentFeedback(user, viewer, rows),
      // The average of what was actually rated; with no records it is unavailable, not zero.
      meta: {
        page,
        pageSize,
        total,
        averageRating: total ? agg._avg.rating : null,
      },
    };
  }

  async myFeedback(user: AuthenticatedUser, q: ListServiceFeedbackDto) {
    const selfId = await this.requireSelf(user);
    const where: Prisma.WorkServiceFeedbackWhereInput = {
      tenantId: user.tenantId,
      recordedByEmployeeId: selfId,
    };
    const { page, pageSize, skip, take } = this.paging(q);
    const [rows, total] = await Promise.all([
      this.prisma.workServiceFeedback.findMany({
        where,
        select: FEEDBACK_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip,
        take,
      }),
      this.prisma.workServiceFeedback.count({ where }),
    ]);
    return {
      items: await this.presentFeedback(user, { selfId, manage: false }, rows),
      meta: { page, pageSize, total },
    };
  }

  async acknowledgeFeedback(
    user: AuthenticatedUser,
    feedbackId: string,
    dto: ActionNoteDto,
  ) {
    const viewer = await this.viewer(user);
    this.assertManager(viewer);
    const row = await this.prisma.workServiceFeedback.findFirst({
      where: {
        AND: [
          { id: feedbackId },
          await this.visibleFeedbackWhere(user, viewer),
        ],
      },
      select: FEEDBACK_SELECT,
    });
    if (!row) throw new NotFoundException('Feedback was not found.');
    if (row.status !== WorkServiceFeedbackStatus.NEW) {
      conflict('WORK_FEEDBACK_ACKNOWLEDGED', 'This feedback was acknowledged.');
    }
    return this.prisma.$transaction(async (tx) => {
      const res = await tx.workServiceFeedback.updateMany({
        where: {
          id: feedbackId,
          tenantId: user.tenantId,
          version: dto.version ?? row.version,
          status: WorkServiceFeedbackStatus.NEW,
        },
        data: {
          status: WorkServiceFeedbackStatus.ACKNOWLEDGED,
          acknowledgedAt: new Date(),
          acknowledgedById: user.userId,
          acknowledgeNote: dto.note.trim(),
          version: { increment: 1 },
        },
      });
      if (res.count !== 1) changed();
      const after = await tx.workServiceFeedback.findFirstOrThrow({
        where: { id: feedbackId, tenantId: user.tenantId },
        select: FEEDBACK_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.FEEDBACK_ACKNOWLEDGED,
          entityType: 'WorkServiceFeedback',
          entityId: feedbackId,
          beforeSnapshot: this.feedbackSnapshot(row),
          afterSnapshot: this.feedbackSnapshot(after),
        },
        tx,
      );
      return (await this.presentFeedback(user, viewer, [after]))[0];
    });
  }
}
