import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AccessRequestStatus,
  Prisma,
  SecurityAccessLevel,
  SecurityPrivilege,
  UserStatus,
} from '@prisma/client';
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { employeeScopeWhere } from '../../common/security/employee-scope';
import { resolveEffectiveAccessLevel } from '../../common/security/rbac-query-scope';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  buildWiredWorkflowEvent,
  workflowTransitionId,
  type WiredWorkflowEventId,
} from '../workflows/workflow-registry';
import type {
  AccessNoteDto,
  AccessReasonDto,
  ConfirmAccessDto,
  CreateAccessRequestDto,
  ListAccessRequestsDto,
} from './dto/access.dto';

/*
 * DP-MASTER WP-14.S3. Access requests with manual-confirmation provisioning.
 *
 *   REQUESTED -> APPROVED -> PROVISION_PENDING -> PROVISIONED -> REVOKE_PENDING -> REVOKED
 *                  \-> REJECTED      \-> CANCELLED (also from REQUESTED)
 *
 * Who may do what is decided by the DATA, not only by a role, because the person who approves
 * access to a system is that system's owner (owner decision D-14.6):
 *   - decide: the resource owner; HR (access-requests.approve at organisation level or wider)
 *     only when the resource names no owner, or names one who is the requester or the person
 *     the access is for. Nobody ever decides a request they made or that is for them.
 *   - provision: the resource's provisioner, or a wide access-requests.provision holder when
 *     none is named. Never the requester, the beneficiary or the person who decided it
 *     (separation of duties); for a removal never the person who asked for it.
 * "Provisioned" is only ever reached through an explicit confirmation by a person: nothing
 * infers it, and a provisioning failure is recorded visibly and stays retryable.
 * Every transition writes an append-only event row and an audit row in the same transaction
 * as the state change, and the state change is a conditional update, so two people racing
 * for the same step get one success and one 409.
 */
const AUDIT = {
  REQUESTED: 'ACCESS_REQUEST_CREATED',
  APPROVED: 'ACCESS_REQUEST_APPROVED',
  REJECTED: 'ACCESS_REQUEST_REJECTED',
  CANCELLED: 'ACCESS_REQUEST_CANCELLED',
  PROVISION_STARTED: 'ACCESS_REQUEST_PROVISION_STARTED',
  PROVISION_FAILED: 'ACCESS_REQUEST_PROVISION_FAILED',
  PROVISIONED: 'ACCESS_REQUEST_PROVISIONED',
  REVOKE_REQUESTED: 'ACCESS_REQUEST_REVOKE_REQUESTED',
  REVOKED: 'ACCESS_REQUEST_REVOKED',
} as const;

const OPEN: AccessRequestStatus[] = [
  AccessRequestStatus.REQUESTED,
  AccessRequestStatus.APPROVED,
  AccessRequestStatus.PROVISION_PENDING,
  AccessRequestStatus.PROVISIONED,
  AccessRequestStatus.REVOKE_PENDING,
];
const PROVISION_QUEUE: AccessRequestStatus[] = [
  AccessRequestStatus.APPROVED,
  AccessRequestStatus.PROVISION_PENDING,
  AccessRequestStatus.REVOKE_PENDING,
];

const REQUEST_SELECT = {
  id: true,
  resourceId: true,
  employeeId: true,
  requestedById: true,
  justification: true,
  status: true,
  decidedById: true,
  decidedAt: true,
  decisionNote: true,
  provisionStartedAt: true,
  provisionedAt: true,
  provisionedById: true,
  confirmationReference: true,
  failedAt: true,
  failureReason: true,
  revokeRequestedAt: true,
  revokeRequestedById: true,
  revokeReason: true,
  revokedAt: true,
  version: true,
  createdAt: true,
  resource: {
    select: {
      id: true,
      key: true,
      name: true,
      kind: true,
      ownerEmployeeId: true,
      provisionerEmployeeId: true,
      providerKey: true,
      archivedAt: true,
    },
  },
} satisfies Prisma.AccessRequestSelect;
type RequestRow = Prisma.AccessRequestGetPayload<{
  select: typeof REQUEST_SELECT;
}>;

type Me = { id: string };

@Injectable()
export class AccessRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------- people

  private async me(user: AuthenticatedUser): Promise<Me | null> {
    return this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, userId: user.userId, isDeleted: false },
      select: { id: true },
    });
  }

  private level(user: AuthenticatedUser, privilege: SecurityPrivilege) {
    return resolveEffectiveAccessLevel(
      user,
      ENTITY_KEYS.ACCESS_REQUESTS,
      privilege,
    );
  }

  /** Organisation level or wider: the HR/administrator reach, as opposed to SELF/team. */
  private wide(user: AuthenticatedUser, privilege: SecurityPrivilege) {
    const level = this.level(user, privilege);
    return (
      level === SecurityAccessLevel.ORGANIZATION ||
      level === SecurityAccessLevel.TENANT
    );
  }

  private async activeEmployee(tenantId: string, id: string) {
    return this.prisma.employee.findFirst({
      where: { tenantId, id, isDeleted: false },
      select: { id: true, userId: true },
    });
  }

  /** Users holding a privilege at organisation level or wider: HR, administrators. */
  private async wideHolders(
    tenantId: string,
    privilege: SecurityPrivilege,
  ): Promise<string[]> {
    const users = await this.prisma.user.findMany({
      where: {
        tenantId,
        status: UserStatus.ACTIVE,
        userRoles: {
          some: {
            role: {
              tenantId,
              rolePrivileges: {
                some: {
                  tenantId,
                  entityKey: ENTITY_KEYS.ACCESS_REQUESTS,
                  privilege,
                  accessLevel: {
                    in: [
                      SecurityAccessLevel.ORGANIZATION,
                      SecurityAccessLevel.TENANT,
                    ],
                  },
                },
              },
            },
          },
        },
      },
      select: { id: true },
      take: 25,
    });
    return users.map((u) => u.id);
  }

  // ----------------------------------------------------------- eligibility

  /**
   * Whether the resource's owner decides this request (true) or HR does (false): HR when
   * no owner is named, the owner has left, or the owner is the requester / beneficiary.
   */
  private ownerDecides(row: RequestRow, ownerActive: boolean) {
    const owner = row.resource.ownerEmployeeId;
    return Boolean(owner && ownerActive && owner !== row.employeeId);
  }

  private canDecide(
    user: AuthenticatedUser,
    me: Me | null,
    row: RequestRow,
    ownerActive: boolean,
    ownerUserId: string | null,
  ) {
    if (row.requestedById === user.userId) return false;
    if (me && row.employeeId === me.id) return false;
    if (this.ownerDecides(row, ownerActive)) {
      return Boolean(me && row.resource.ownerEmployeeId === me.id);
    }
    // Fallback: an owner who is the requester is not the owner for this request.
    void ownerUserId;
    return this.wide(user, SecurityPrivilege.APPROVE);
  }

  private canProvision(
    user: AuthenticatedUser,
    me: Me | null,
    row: RequestRow,
  ) {
    if (row.requestedById === user.userId) return false;
    if (me && row.employeeId === me.id) return false;
    if (row.decidedById === user.userId) return false;
    if (
      row.status === AccessRequestStatus.REVOKE_PENDING &&
      row.revokeRequestedById === user.userId
    ) {
      return false;
    }
    const designated = row.resource.provisionerEmployeeId;
    if (designated) return Boolean(me && designated === me.id);
    return this.wide(user, SecurityPrivilege.ASSIGN);
  }

  private canRevoke(user: AuthenticatedUser, me: Me | null, row: RequestRow) {
    if (
      me &&
      row.employeeId === me.id &&
      !this.wide(user, SecurityPrivilege.MANAGE)
    ) {
      return false;
    }
    return (
      this.wide(user, SecurityPrivilege.MANAGE) ||
      Boolean(me && row.resource.ownerEmployeeId === me.id)
    );
  }

  private canCancel(user: AuthenticatedUser, me: Me | null, row: RequestRow) {
    return (
      row.requestedById === user.userId ||
      Boolean(me && row.employeeId === me.id) ||
      this.wide(user, SecurityPrivilege.MANAGE)
    );
  }

  private async actions(
    user: AuthenticatedUser,
    me: Me | null,
    row: RequestRow,
  ) {
    const owner = row.resource.ownerEmployeeId
      ? await this.activeEmployee(user.tenantId, row.resource.ownerEmployeeId)
      : null;
    const decide =
      row.status === AccessRequestStatus.REQUESTED &&
      this.canDecide(user, me, row, Boolean(owner), owner?.userId ?? null);
    const provision = this.canProvision(user, me, row);
    return {
      approve: decide,
      reject: decide,
      cancel:
        (row.status === AccessRequestStatus.REQUESTED ||
          row.status === AccessRequestStatus.APPROVED) &&
        this.canCancel(user, me, row),
      startProvisioning:
        row.status === AccessRequestStatus.APPROVED && provision,
      confirmProvisioned:
        row.status === AccessRequestStatus.PROVISION_PENDING && provision,
      reportFailure:
        row.status === AccessRequestStatus.PROVISION_PENDING && provision,
      requestRevoke:
        row.status === AccessRequestStatus.PROVISIONED &&
        this.canRevoke(user, me, row),
      confirmRevoked:
        row.status === AccessRequestStatus.REVOKE_PENDING && provision,
    };
  }

  // ----------------------------------------------------------------- reads

  private async visibleWhere(
    user: AuthenticatedUser,
    me: Me | null,
  ): Promise<Prisma.AccessRequestWhereInput> {
    const level = this.level(user, SecurityPrivilege.READ);
    if (level === SecurityAccessLevel.NONE) {
      throw new ForbiddenException('You cannot read access requests.');
    }
    const or: Prisma.AccessRequestWhereInput[] = [
      { requestedById: user.userId },
    ];
    if (me) {
      or.push(
        { employeeId: me.id },
        { resource: { ownerEmployeeId: me.id } },
        { resource: { provisionerEmployeeId: me.id } },
      );
    }
    if (level !== SecurityAccessLevel.SELF) {
      const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
      if (scope && Object.keys(scope).length === 0) {
        return { tenantId: user.tenantId };
      } else if (scope) {
        const reach = await this.prisma.employee.findMany({
          where: {
            AND: [{ tenantId: user.tenantId, isDeleted: false }, scope],
          },
          select: { id: true },
          take: 5000,
        });
        or.push({ employeeId: { in: reach.map((e) => e.id) } });
      }
    }
    return { tenantId: user.tenantId, OR: or };
  }

  private async names(
    tenantId: string,
    employeeIds: string[],
    userIds: string[],
  ) {
    const rows = await this.prisma.employee.findMany({
      where: {
        tenantId,
        OR: [
          { id: { in: [...new Set(employeeIds)] } },
          { userId: { in: [...new Set(userIds)] } },
        ],
      },
      select: { id: true, userId: true, firstName: true, lastName: true },
    });
    const byEmployee = new Map<string, string>();
    const byUser = new Map<string, string>();
    for (const r of rows) {
      const name = `${r.firstName} ${r.lastName}`.trim();
      byEmployee.set(r.id, name);
      if (r.userId) byUser.set(r.userId, name);
    }
    return { byEmployee, byUser };
  }

  private async present(
    user: AuthenticatedUser,
    me: Me | null,
    rows: RequestRow[],
  ) {
    const { byEmployee, byUser } = await this.names(
      user.tenantId,
      rows.flatMap((r) => [r.employeeId, r.resource.ownerEmployeeId ?? '']),
      rows.flatMap((r) => [
        r.requestedById,
        r.decidedById ?? '',
        r.provisionedById ?? '',
      ]),
    );
    return Promise.all(
      rows.map(async (r) => ({
        id: r.id,
        status: r.status,
        version: r.version,
        resource: {
          id: r.resource.id,
          key: r.resource.key,
          name: r.resource.name,
          kind: r.resource.kind,
          providerKey: r.resource.providerKey,
          archived: Boolean(r.resource.archivedAt),
          ownerName: r.resource.ownerEmployeeId
            ? (byEmployee.get(r.resource.ownerEmployeeId) ?? null)
            : null,
        },
        employeeName: byEmployee.get(r.employeeId) ?? null,
        forMe: Boolean(me && me.id === r.employeeId),
        requestedByName: byUser.get(r.requestedById) ?? null,
        justification: r.justification,
        decidedByName: r.decidedById
          ? (byUser.get(r.decidedById) ?? null)
          : null,
        decidedAt: r.decidedAt,
        decisionNote: r.decisionNote,
        provisionStartedAt: r.provisionStartedAt,
        provisionedAt: r.provisionedAt,
        provisionedByName: r.provisionedById
          ? (byUser.get(r.provisionedById) ?? null)
          : null,
        confirmationReference: r.confirmationReference,
        failedAt: r.failedAt,
        failureReason: r.failureReason,
        revokeRequestedAt: r.revokeRequestedAt,
        revokeReason: r.revokeReason,
        revokedAt: r.revokedAt,
        createdAt: r.createdAt,
        can: await this.actions(user, me, r),
      })),
    );
  }

  async list(user: AuthenticatedUser, query: ListAccessRequestsDto) {
    const me = await this.me(user);
    const visible = await this.visibleWhere(user, me);
    const and: Prisma.AccessRequestWhereInput[] = [visible];
    if (query.status) and.push({ status: query.status });
    if (query.resourceId) and.push({ resourceId: query.resourceId });
    if (query.employeeId) and.push({ employeeId: query.employeeId });
    if (query.scope === 'mine') {
      and.push({
        OR: [
          { requestedById: user.userId },
          ...(me ? [{ employeeId: me.id }] : []),
        ],
      });
    } else if (query.scope === 'approve') {
      and.push({
        status: AccessRequestStatus.REQUESTED,
        requestedById: { not: user.userId },
        ...(me ? { employeeId: { not: me.id } } : {}),
        OR: [
          ...(me ? [{ resource: { ownerEmployeeId: me.id } }] : []),
          ...(this.wide(user, SecurityPrivilege.APPROVE)
            ? [{ resource: { ownerEmployeeId: null } }]
            : []),
        ],
      });
    } else if (query.scope === 'provision') {
      and.push({
        status: { in: PROVISION_QUEUE },
        requestedById: { not: user.userId },
        ...(me ? { employeeId: { not: me.id } } : {}),
        OR: [
          ...(me ? [{ resource: { provisionerEmployeeId: me.id } }] : []),
          ...(this.wide(user, SecurityPrivilege.ASSIGN)
            ? [{ resource: { provisionerEmployeeId: null } }]
            : []),
        ],
      });
    }
    const where: Prisma.AccessRequestWhereInput = { AND: and };
    const [rows, total] = await Promise.all([
      this.prisma.accessRequest.findMany({
        where,
        select: REQUEST_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: query.take ?? 50,
        skip: query.skip ?? 0,
      }),
      this.prisma.accessRequest.count({ where }),
    ]);
    return { total, items: await this.present(user, me, rows) };
  }

  async detail(user: AuthenticatedUser, id: string) {
    const me = await this.me(user);
    const visible = await this.visibleWhere(user, me);
    const row = await this.prisma.accessRequest.findFirst({
      where: { AND: [visible, { id }] },
      select: REQUEST_SELECT,
    });
    if (!row) throw new NotFoundException('Access request not found.');
    const [item] = await this.present(user, me, [row]);
    const events = await this.prisma.accessRequestEvent.findMany({
      where: { tenantId: user.tenantId, requestId: id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        fromStatus: true,
        toStatus: true,
        actorUserId: true,
        note: true,
        createdAt: true,
      },
    });
    const { byUser } = await this.names(
      user.tenantId,
      [],
      events.map((e) => e.actorUserId ?? ''),
    );
    return {
      ...item,
      events: events.map((e) => ({
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        // No actor: a provisioning adapter settled the step, not a person.
        actorName: e.actorUserId
          ? (byUser.get(e.actorUserId) ?? null)
          : 'Provisioning provider',
        note: e.note,
        createdAt: e.createdAt,
      })),
    };
  }

  // ---------------------------------------------------------------- writes

  async create(user: AuthenticatedUser, dto: CreateAccessRequestDto) {
    const me = await this.me(user);
    const resource = await this.prisma.accessResource.findFirst({
      where: { tenantId: user.tenantId, id: dto.resourceId, archivedAt: null },
      select: { id: true, key: true, name: true },
    });
    if (!resource) throw new NotFoundException('Access resource not found.');
    let beneficiaryId = me?.id ?? null;
    if (dto.employeeId && dto.employeeId !== me?.id) {
      const level = this.level(user, SecurityPrivilege.CREATE);
      const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
      const reachable =
        level !== SecurityAccessLevel.SELF &&
        level !== SecurityAccessLevel.NONE &&
        scope !== null
          ? await this.prisma.employee.findFirst({
              where: {
                AND: [
                  {
                    tenantId: user.tenantId,
                    id: dto.employeeId,
                    isDeleted: false,
                  },
                  scope,
                ],
              },
              select: { id: true },
            })
          : null;
      if (!reachable) throw new NotFoundException('Employee not found.');
      beneficiaryId = reachable.id;
    }
    if (!beneficiaryId) {
      throw new BadRequestException({
        code: 'ACCESS_REQUEST_NO_EMPLOYEE',
        message: 'Your account has no employee record to request access for.',
      });
    }
    const forEmployee = beneficiaryId;
    const open = await this.prisma.accessRequest.findFirst({
      where: {
        tenantId: user.tenantId,
        resourceId: resource.id,
        employeeId: forEmployee,
        status: { in: OPEN },
      },
      select: { id: true },
    });
    if (open) this.alreadyOpen();
    let createdId = '';
    try {
      createdId = await this.prisma.$transaction(async (tx) => {
        const created = await tx.accessRequest.create({
          data: {
            tenantId: user.tenantId,
            resourceId: resource.id,
            employeeId: forEmployee,
            requestedById: user.userId,
            justification: dto.justification,
          },
          select: { id: true },
        });
        await this.record(
          tx,
          user,
          created.id,
          null,
          'REQUESTED',
          AUDIT.REQUESTED,
          null,
          {
            resourceKey: resource.key,
            employeeId: forEmployee,
          },
        );
        return created.id;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        this.alreadyOpen();
      }
      throw error;
    }
    const row = await this.loadRow(user, createdId);
    await this.notifyApprovers(user, row);
    return this.detail(user, createdId);
  }

  private alreadyOpen(): never {
    throw new ConflictException({
      code: 'ACCESS_REQUEST_ALREADY_OPEN',
      message: 'There is already an open request for this access.',
    });
  }

  private async loadRow(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.accessRequest.findFirst({
      where: { id, tenantId: user.tenantId },
      select: REQUEST_SELECT,
    });
    if (!row) throw new NotFoundException('Access request not found.');
    return row;
  }

  /** The request, if the caller may see it at all; a request they may not see is a 404. */
  private async visibleRow(user: AuthenticatedUser, me: Me | null, id: string) {
    const visible = await this.visibleWhere(user, me);
    const row = await this.prisma.accessRequest.findFirst({
      where: { AND: [visible, { id }] },
      select: REQUEST_SELECT,
    });
    if (!row) throw new NotFoundException('Access request not found.');
    return row;
  }

  private async record(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    requestId: string,
    from: AccessRequestStatus | null,
    to: AccessRequestStatus,
    action: string,
    note: string | null,
    snapshot: Record<string, unknown>,
    before: Record<string, unknown> | null = null,
  ) {
    await tx.accessRequestEvent.create({
      data: {
        tenantId: user.tenantId,
        requestId,
        fromStatus: from,
        toStatus: to,
        actorUserId: user.userId,
        note,
      },
    });
    await this.audit.log(
      {
        tenantId: user.tenantId,
        actorUserId: user.userId,
        action,
        entityType: 'AccessRequest',
        entityId: requestId,
        beforeSnapshot: before ?? { status: from },
        afterSnapshot: { status: to, ...snapshot },
      },
      tx,
    );
  }

  /**
   * One guarded step. `from` is the set of states the step may start in; the conditional
   * update makes a concurrent second attempt (or a step taken from a stale screen) a 409.
   */
  private async step(
    user: AuthenticatedUser,
    id: string,
    spec: {
      from: AccessRequestStatus[];
      to: AccessRequestStatus;
      allowed: (
        me: Me | null,
        row: RequestRow,
        ownerActive: boolean,
        ownerUserId: string | null,
      ) => boolean;
      data: Prisma.AccessRequestUncheckedUpdateManyInput;
      action: string;
      note: string | null;
      snapshot: Record<string, unknown>;
      event?: WiredWorkflowEventId;
      recipients?: (row: RequestRow) => Promise<string[]>;
    },
  ) {
    const me = await this.me(user);
    const row = await this.visibleRow(user, me, id);
    const owner = row.resource.ownerEmployeeId
      ? await this.activeEmployee(user.tenantId, row.resource.ownerEmployeeId)
      : null;
    if (!spec.allowed(me, row, Boolean(owner), owner?.userId ?? null)) {
      throw new ForbiddenException(
        'You may not take this step on this request.',
      );
    }
    if (!spec.from.includes(row.status)) this.stale(row.status);
    const recipientUserIds = spec.recipients ? await spec.recipients(row) : [];
    const event = spec.event
      ? buildWiredWorkflowEvent(spec.event, {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          relatedEntityId: row.id,
          relatedRecordNumber: row.resource.key,
          transitionId: workflowTransitionId(
            spec.to.toLowerCase(),
            `${row.id}:${row.version + 1}`,
          ),
          metadata: {
            recipientUserIds,
            message: `${row.resource.name}: ${spec.to.replace(/_/g, ' ').toLowerCase()}.`,
            targetUrl: '/work/access',
          },
        })
      : null;
    let enqueued = false;
    await this.prisma.$transaction(async (tx) => {
      const moved = await tx.accessRequest.updateMany({
        where: { id, tenantId: user.tenantId, status: row.status },
        data: {
          ...spec.data,
          status: spec.to,
          version: { increment: 1 },
        },
      });
      if (moved.count !== 1) this.stale(row.status);
      await this.record(
        tx,
        user,
        id,
        row.status,
        spec.to,
        spec.action,
        spec.note,
        spec.snapshot,
      );
      if (event && recipientUserIds.length) {
        enqueued = await this.notifications.enqueueWorkflowEventInTransaction(
          tx,
          event,
        );
      }
    });
    if (event && recipientUserIds.length) {
      await this.notifications.emit({ ...event, workflowEnqueued: enqueued });
    }
    return this.detail(user, id);
  }

  private stale(status: AccessRequestStatus): never {
    throw new ConflictException({
      code: 'ACCESS_REQUEST_STATE_CHANGED',
      message: `This request is now ${status.replace(/_/g, ' ').toLowerCase()}; reload it.`,
    });
  }

  private async userIdsOf(tenantId: string, employeeIds: string[]) {
    const rows = await this.prisma.employee.findMany({
      where: { tenantId, id: { in: employeeIds } },
      select: { userId: true },
    });
    return rows.map((r) => r.userId).filter((u): u is string => !!u);
  }

  private async notifyApprovers(user: AuthenticatedUser, row: RequestRow) {
    const owner = row.resource.ownerEmployeeId
      ? await this.activeEmployee(user.tenantId, row.resource.ownerEmployeeId)
      : null;
    const people = this.ownerDecides(row, Boolean(owner))
      ? owner?.userId
        ? [owner.userId]
        : []
      : await this.wideHolders(user.tenantId, SecurityPrivilege.APPROVE);
    const recipientUserIds = [
      ...new Set(people.filter((id) => id !== user.userId)),
    ];
    if (!recipientUserIds.length) return;
    const event = buildWiredWorkflowEvent('ACCESS_REQUEST_SUBMITTED', {
      tenantId: user.tenantId,
      actorUserId: user.userId,
      relatedEntityId: row.id,
      relatedRecordNumber: row.resource.key,
      transitionId: workflowTransitionId('requested', row.id),
      metadata: {
        recipientUserIds,
        message: `Access to ${row.resource.name} was requested and needs your decision.`,
        targetUrl: '/work/access',
      },
    });
    try {
      await this.notifications.emit(event);
    } catch {
      // The request already exists; a notification failure must not undo it.
    }
  }

  approve(user: AuthenticatedUser, id: string, dto: AccessNoteDto) {
    const note = dto.note?.trim() || null;
    return this.step(user, id, {
      from: [AccessRequestStatus.REQUESTED],
      to: AccessRequestStatus.APPROVED,
      allowed: (me, row, active, ownerUser) =>
        this.canDecide(user, me, row, active, ownerUser),
      data: {
        decidedById: user.userId,
        decidedAt: new Date(),
        decisionNote: note,
      },
      action: AUDIT.APPROVED,
      note,
      snapshot: { decisionNote: note },
      event: 'ACCESS_REQUEST_APPROVED',
      recipients: async (row) => {
        const designated = row.resource.provisionerEmployeeId
          ? await this.userIdsOf(user.tenantId, [
              row.resource.provisionerEmployeeId,
            ])
          : await this.wideHolders(user.tenantId, SecurityPrivilege.ASSIGN);
        return designated.filter((u) => u !== user.userId);
      },
    });
  }

  reject(user: AuthenticatedUser, id: string, dto: AccessNoteDto) {
    const note = dto.note?.trim();
    if (!note) {
      throw new BadRequestException({
        code: 'ACCESS_REQUEST_REASON_REQUIRED',
        message: 'Say why the request is rejected.',
      });
    }
    return this.step(user, id, {
      from: [AccessRequestStatus.REQUESTED],
      to: AccessRequestStatus.REJECTED,
      allowed: (me, row, active, ownerUser) =>
        this.canDecide(user, me, row, active, ownerUser),
      data: {
        decidedById: user.userId,
        decidedAt: new Date(),
        decisionNote: note,
      },
      action: AUDIT.REJECTED,
      note,
      snapshot: { decisionNote: note },
      event: 'ACCESS_REQUEST_REJECTED',
      recipients: (row) => this.requesterAndBeneficiary(user, row),
    });
  }

  cancel(user: AuthenticatedUser, id: string, dto: AccessNoteDto) {
    const note = dto.note?.trim() || null;
    return this.step(user, id, {
      from: [AccessRequestStatus.REQUESTED, AccessRequestStatus.APPROVED],
      to: AccessRequestStatus.CANCELLED,
      allowed: (me, row) => this.canCancel(user, me, row),
      data: {},
      action: AUDIT.CANCELLED,
      note,
      snapshot: {},
    });
  }

  startProvisioning(user: AuthenticatedUser, id: string) {
    return this.step(user, id, {
      from: [AccessRequestStatus.APPROVED],
      to: AccessRequestStatus.PROVISION_PENDING,
      allowed: (me, row) => this.canProvision(user, me, row),
      data: {
        provisionStartedAt: new Date(),
        provisionStartedById: user.userId,
        failedAt: null,
        failureReason: null,
      },
      action: AUDIT.PROVISION_STARTED,
      note: null,
      snapshot: {},
    });
  }

  confirmProvisioned(
    user: AuthenticatedUser,
    id: string,
    dto: ConfirmAccessDto,
  ) {
    const reference = dto.reference?.trim() || null;
    return this.step(user, id, {
      from: [AccessRequestStatus.PROVISION_PENDING],
      to: AccessRequestStatus.PROVISIONED,
      allowed: (me, row) => this.canProvision(user, me, row),
      data: {
        provisionedAt: new Date(),
        provisionedById: user.userId,
        confirmationReference: reference,
        failedAt: null,
        failureReason: null,
      },
      action: AUDIT.PROVISIONED,
      note: reference,
      snapshot: { confirmationReference: reference },
      event: 'ACCESS_REQUEST_PROVISIONED',
      recipients: (row) => this.requesterAndBeneficiary(user, row),
    });
  }

  /** The external change failed: record it visibly; the request stays pending and retryable. */
  async reportFailure(
    user: AuthenticatedUser,
    id: string,
    dto: AccessReasonDto,
  ) {
    const reason = dto.reason.trim();
    const me = await this.me(user);
    const row = await this.visibleRow(user, me, id);
    if (!this.canProvision(user, me, row)) {
      throw new ForbiddenException(
        'You may not take this step on this request.',
      );
    }
    if (row.status !== AccessRequestStatus.PROVISION_PENDING) {
      this.stale(row.status);
    }
    await this.prisma.$transaction(async (tx) => {
      const moved = await tx.accessRequest.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          status: AccessRequestStatus.PROVISION_PENDING,
        },
        data: {
          failedAt: new Date(),
          failureReason: reason,
          version: { increment: 1 },
        },
      });
      if (moved.count !== 1) this.stale(row.status);
      await this.record(
        tx,
        user,
        id,
        row.status,
        row.status,
        AUDIT.PROVISION_FAILED,
        reason,
        { failureReason: reason },
      );
    });
    return this.detail(user, id);
  }

  requestRevoke(user: AuthenticatedUser, id: string, dto: AccessReasonDto) {
    const reason = dto.reason.trim();
    return this.step(user, id, {
      from: [AccessRequestStatus.PROVISIONED],
      to: AccessRequestStatus.REVOKE_PENDING,
      allowed: (me, row) => this.canRevoke(user, me, row),
      data: {
        revokeRequestedAt: new Date(),
        revokeRequestedById: user.userId,
        revokeReason: reason,
        failedAt: null,
        failureReason: null,
      },
      action: AUDIT.REVOKE_REQUESTED,
      note: reason,
      snapshot: { revokeReason: reason },
    });
  }

  confirmRevoked(user: AuthenticatedUser, id: string, dto: ConfirmAccessDto) {
    const reference = dto.reference?.trim() || null;
    return this.step(user, id, {
      from: [AccessRequestStatus.REVOKE_PENDING],
      to: AccessRequestStatus.REVOKED,
      allowed: (me, row) => this.canProvision(user, me, row),
      data: { revokedAt: new Date(), revokedById: user.userId },
      action: AUDIT.REVOKED,
      note: reference,
      snapshot: { confirmationReference: reference },
      event: 'ACCESS_REQUEST_REVOKED',
      recipients: (row) => this.requesterAndBeneficiary(user, row),
    });
  }

  /**
   * For the provisioning service: the request, if the caller may see it and may carry the
   * change out. Same rules as confirming by hand (designated provisioner, or a wide
   * provision holder; never the requester, the beneficiary, the decider, or for a removal the
   * person who asked for it).
   */
  async assertMayProvision(user: AuthenticatedUser, id: string) {
    const me = await this.me(user);
    const row = await this.visibleRow(user, me, id);
    if (!this.canProvision(user, me, row)) {
      throw new ForbiddenException(
        'You may not take this step on this request.',
      );
    }
    return row;
  }

  /**
   * A provisioning adapter settled a step: the provider confirmed it (or, for a failure, said
   * it could not). The actor is the adapter, not a person, so the event and audit rows carry
   * no user. Same guarantees as a person's step: one conditional update from the one state it
   * may start in (a second settlement is a 409), the event and audit rows in the same
   * transaction, and a durable notification.
   */
  async settleFromProvider(
    tenantId: string,
    id: string,
    result:
      | {
          kind: 'CONFIRMED';
          operation: 'PROVISION' | 'REVOKE';
          reference: string;
        }
      | { kind: 'FAILED'; reason: string },
    provider: string,
  ) {
    const row = await this.prisma.accessRequest.findFirst({
      where: { id, tenantId },
      select: REQUEST_SELECT,
    });
    if (!row) throw new NotFoundException('Access request not found.');
    const beneficiary = await this.userIdsOf(tenantId, [row.employeeId]);
    const recipientUserIds = [...new Set([row.requestedById, ...beneficiary])];
    if (result.kind === 'FAILED') {
      if (
        row.status !== AccessRequestStatus.PROVISION_PENDING &&
        row.status !== AccessRequestStatus.REVOKE_PENDING
      ) {
        this.stale(row.status);
      }
      await this.prisma.$transaction(async (tx) => {
        const moved = await tx.accessRequest.updateMany({
          where: { id, tenantId, status: row.status },
          data: {
            failedAt: new Date(),
            failureReason: result.reason,
            version: { increment: 1 },
          },
        });
        if (moved.count !== 1) this.stale(row.status);
        await this.recordSystem(
          tx,
          tenantId,
          id,
          row.status,
          row.status,
          AUDIT.PROVISION_FAILED,
          result.reason,
          { failureReason: result.reason, provider },
        );
      });
      return;
    }
    const provisioning = result.operation === 'PROVISION';
    const from = provisioning
      ? AccessRequestStatus.PROVISION_PENDING
      : AccessRequestStatus.REVOKE_PENDING;
    const to = provisioning
      ? AccessRequestStatus.PROVISIONED
      : AccessRequestStatus.REVOKED;
    if (row.status !== from) this.stale(row.status);
    const reference = `${provider}:${result.reference}`.slice(0, 200);
    const event = buildWiredWorkflowEvent(
      provisioning ? 'ACCESS_REQUEST_PROVISIONED' : 'ACCESS_REQUEST_REVOKED',
      {
        tenantId,
        actorUserId: null,
        relatedEntityId: row.id,
        relatedRecordNumber: row.resource.key,
        transitionId: workflowTransitionId(
          to.toLowerCase(),
          `${row.id}:${row.version + 1}`,
        ),
        metadata: {
          recipientUserIds,
          message: `${row.resource.name}: ${to.replace(/_/g, ' ').toLowerCase()}.`,
          targetUrl: '/work/access',
        },
      },
    );
    let enqueued = false;
    await this.prisma.$transaction(async (tx) => {
      const moved = await tx.accessRequest.updateMany({
        where: { id, tenantId, status: from },
        data: provisioning
          ? {
              status: to,
              provisionedAt: new Date(),
              provisionedById: null,
              confirmationReference: reference,
              failedAt: null,
              failureReason: null,
              version: { increment: 1 },
            }
          : {
              status: to,
              revokedAt: new Date(),
              revokedById: null,
              version: { increment: 1 },
            },
      });
      if (moved.count !== 1) this.stale(row.status);
      await this.recordSystem(
        tx,
        tenantId,
        id,
        from,
        to,
        provisioning ? AUDIT.PROVISIONED : AUDIT.REVOKED,
        reference,
        { confirmationReference: reference, provider },
      );
      if (recipientUserIds.length) {
        enqueued = await this.notifications.enqueueWorkflowEventInTransaction(
          tx,
          event,
        );
      }
    });
    if (recipientUserIds.length) {
      await this.notifications.emit({ ...event, workflowEnqueued: enqueued });
    }
  }

  private async recordSystem(
    tx: Prisma.TransactionClient,
    tenantId: string,
    requestId: string,
    from: AccessRequestStatus,
    to: AccessRequestStatus,
    action: string,
    note: string | null,
    snapshot: Record<string, unknown>,
  ) {
    await tx.accessRequestEvent.create({
      data: {
        tenantId,
        requestId,
        fromStatus: from,
        toStatus: to,
        actorUserId: null,
        note,
      },
    });
    await this.audit.log(
      {
        tenantId,
        actorUserId: null,
        action,
        entityType: 'AccessRequest',
        entityId: requestId,
        beforeSnapshot: { status: from },
        afterSnapshot: { status: to, ...snapshot },
      },
      tx,
    );
  }

  private async requesterAndBeneficiary(
    user: AuthenticatedUser,
    row: RequestRow,
  ) {
    const beneficiary = await this.userIdsOf(user.tenantId, [row.employeeId]);
    return [
      ...new Set(
        [row.requestedById, ...beneficiary].filter((u) => u !== user.userId),
      ),
    ];
  }
}
