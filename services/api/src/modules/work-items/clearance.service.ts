import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AccessRequestStatus,
  ClearanceCaseStatus,
  ClearanceItemKind,
  EmployeeEmploymentStatus,
  Prisma,
  SecurityAccessLevel,
  SecurityPrivilege,
  WorkAssetAssigneeKind,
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
} from '../workflows/workflow-registry';
import type {
  ListClearanceDto,
  OpenClearanceDto,
  WaiveClearanceItemDto,
} from './dto/clearance.dto';

/*
 * DP-MASTER WP-14.S4. Clearance when someone leaves or moves: the equipment they still hold
 * and the access they still have, as one checklist.
 *
 *   - A case is opened once per separation event (employee + kind + effective date); opening
 *     again returns the same case and adds only items that appeared since, so it is safe to
 *     call from a screen, a retry or the WP-08 exit wizard.
 *   - An item mirrors its source and is never copied: an equipment item is cleared when its
 *     assignment has ended, an access item when its request is REVOKED, CANCELLED or REJECTED.
 *     Nothing here marks an item cleared on anyone's say-so.
 *   - The only stored decision is a WAIVER: HR or an administrator (clearance.waive at
 *     organisation level or wider), with a written reason, audited; never the person leaving,
 *     and never a manager alone (managers do not hold the key).
 *   - A case completes only when every item is cleared or waived. Completion publishes
 *     `clearance.completed` once per case (the contract the exit wizard consumes) and is
 *     itself idempotent.
 *   - Whether a leaver can still sign in is not decided here: ending access on termination is
 *     the employees module's job (and is asserted by this module's end-to-end test).
 */
const AUDIT = {
  OPENED: 'CLEARANCE_OPENED',
  ITEMS_ADDED: 'CLEARANCE_ITEMS_ADDED',
  WAIVED: 'CLEARANCE_ITEM_WAIVED',
  COMPLETED: 'CLEARANCE_COMPLETED',
} as const;

/** Access requests that mean the person has, or may be about to get, access. */
const LIVE_ACCESS: AccessRequestStatus[] = [
  AccessRequestStatus.REQUESTED,
  AccessRequestStatus.APPROVED,
  AccessRequestStatus.PROVISION_PENDING,
  AccessRequestStatus.PROVISIONED,
  AccessRequestStatus.REVOKE_PENDING,
];

type ItemState = 'CLEARED' | 'OPEN' | 'WAIVED';

@Injectable()
export class ClearanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  private level(user: AuthenticatedUser, privilege: SecurityPrivilege) {
    return resolveEffectiveAccessLevel(user, ENTITY_KEYS.CLEARANCE, privilege);
  }

  private wide(user: AuthenticatedUser, privilege: SecurityPrivilege) {
    const level = this.level(user, privilege);
    return (
      level === SecurityAccessLevel.ORGANIZATION ||
      level === SecurityAccessLevel.TENANT
    );
  }

  private async me(user: AuthenticatedUser) {
    return this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, userId: user.userId, isDeleted: false },
      select: { id: true },
    });
  }

  /** Which employees' cases the caller may see: themselves, or those in their employee reach. */
  private async visibleWhere(
    user: AuthenticatedUser,
  ): Promise<Prisma.ClearanceCaseWhereInput> {
    const level = this.level(user, SecurityPrivilege.READ);
    if (level === SecurityAccessLevel.NONE) {
      throw new ForbiddenException('You cannot read clearance.');
    }
    const me = await this.me(user);
    if (level === SecurityAccessLevel.SELF) {
      return { tenantId: user.tenantId, employeeId: me?.id ?? 'none' };
    }
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    if (scope === null) {
      return { tenantId: user.tenantId, employeeId: me?.id ?? 'none' };
    }
    if (Object.keys(scope).length === 0) return { tenantId: user.tenantId };
    const reach = await this.prisma.employee.findMany({
      where: { AND: [{ tenantId: user.tenantId }, scope] },
      select: { id: true },
      take: 5000,
    });
    return {
      tenantId: user.tenantId,
      employeeId: { in: reach.map((e) => e.id) },
    };
  }

  // ------------------------------------------------------------- the view

  private async view(user: AuthenticatedUser, caseId: string) {
    const row = await this.prisma.clearanceCase.findFirst({
      where: { id: caseId, tenantId: user.tenantId },
      include: {
        items: {
          orderBy: [{ kind: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
          include: { exception: true },
        },
      },
    });
    if (!row) throw new NotFoundException('Clearance case not found.');

    const assetIds = row.items
      .filter((i) => i.kind === ClearanceItemKind.ASSET)
      .map((i) => i.sourceId);
    const accessIds = row.items
      .filter((i) => i.kind === ClearanceItemKind.ACCESS)
      .map((i) => i.sourceId);
    const [assignments, requests, employee] = await Promise.all([
      this.prisma.workAssetAssignment.findMany({
        where: { tenantId: user.tenantId, id: { in: assetIds } },
        select: { id: true, endsAt: true },
      }),
      this.prisma.accessRequest.findMany({
        where: { tenantId: user.tenantId, id: { in: accessIds } },
        select: { id: true, status: true },
      }),
      this.prisma.employee.findFirst({
        where: { tenantId: user.tenantId, id: row.employeeId },
        select: { firstName: true, lastName: true, employmentStatus: true },
      }),
    ]);
    const ended = new Map(assignments.map((a) => [a.id, a.endsAt]));
    const status = new Map(requests.map((r) => [r.id, r.status]));
    const waiverAuthors = await this.prisma.employee.findMany({
      where: {
        tenantId: user.tenantId,
        userId: {
          in: row.items
            .map((i) => i.exception?.waivedById)
            .filter((id): id is string => !!id),
        },
      },
      select: { userId: true, firstName: true, lastName: true },
    });
    const author = new Map(
      waiverAuthors.map((p) => [
        p.userId,
        `${p.firstName} ${p.lastName}`.trim(),
      ]),
    );

    const items = row.items.map((item) => {
      const cleared =
        item.kind === ClearanceItemKind.ASSET
          ? Boolean(ended.get(item.sourceId))
          : !LIVE_ACCESS.includes(
              status.get(item.sourceId) ?? AccessRequestStatus.REVOKED,
            );
      const state: ItemState = cleared
        ? 'CLEARED'
        : item.exception
          ? 'WAIVED'
          : 'OPEN';
      return {
        id: item.id,
        kind: item.kind,
        label: item.label,
        state,
        waiver: item.exception
          ? {
              reason: item.exception.reason,
              byName: author.get(item.exception.waivedById) ?? null,
              at: item.exception.createdAt,
            }
          : null,
      };
    });
    const open = items.filter((i) => i.state === 'OPEN').length;
    const me = await this.me(user);
    return {
      id: row.id,
      employeeName: employee
        ? `${employee.firstName} ${employee.lastName}`.trim()
        : null,
      forMe: Boolean(me && me.id === row.employeeId),
      kind: row.kind,
      effectiveOn: row.effectiveOn,
      status: row.status,
      completedAt: row.completedAt,
      items,
      openItems: open,
      /** True when every item is cleared or waived: the case may be finished. */
      ready: open === 0,
      can: {
        waive:
          row.status === ClearanceCaseStatus.OPEN &&
          this.wide(user, SecurityPrivilege.APPROVE) &&
          !(me && me.id === row.employeeId),
        complete:
          row.status === ClearanceCaseStatus.OPEN &&
          this.wide(user, SecurityPrivilege.MANAGE),
      },
    };
  }

  async list(user: AuthenticatedUser, query: ListClearanceDto) {
    const visible = await this.visibleWhere(user);
    const where: Prisma.ClearanceCaseWhereInput = {
      AND: [visible, ...(query.status ? [{ status: query.status }] : [])],
    };
    const [rows, total] = await Promise.all([
      this.prisma.clearanceCase.findMany({
        where,
        select: { id: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: query.take ?? 50,
        skip: query.skip ?? 0,
      }),
      this.prisma.clearanceCase.count({ where }),
    ]);
    const items: Array<Awaited<ReturnType<ClearanceService['view']>>> = [];
    for (const r of rows) items.push(await this.view(user, r.id));
    return { total, items };
  }

  async detail(user: AuthenticatedUser, id: string) {
    const visible = await this.visibleWhere(user);
    const found = await this.prisma.clearanceCase.findFirst({
      where: { AND: [visible, { id }] },
      select: { id: true },
    });
    if (!found) throw new NotFoundException('Clearance case not found.');
    return this.view(user, id);
  }

  /** The read contract for the exit wizard: the employee's latest case. */
  async latestForEmployee(user: AuthenticatedUser, employeeId: string) {
    const visible = await this.visibleWhere(user);
    const found = await this.prisma.clearanceCase.findFirst({
      where: { AND: [visible, { employeeId }] },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      select: { id: true },
    });
    if (!found)
      throw new NotFoundException('No clearance case for this person.');
    return this.view(user, found.id);
  }

  /** Terminated or leaving people with no clearance case yet. */
  async pending(user: AuthenticatedUser) {
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    if (scope === null) return { items: [] };
    const people = await this.prisma.employee.findMany({
      where: {
        AND: [
          {
            tenantId: user.tenantId,
            isDeleted: false,
            employmentStatus: EmployeeEmploymentStatus.TERMINATED,
            terminationDate: { not: null },
          },
          scope,
        ],
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        terminationDate: true,
      },
      orderBy: [{ terminationDate: 'desc' }, { id: 'asc' }],
      take: 100,
    });
    const have = await this.prisma.clearanceCase.findMany({
      where: {
        tenantId: user.tenantId,
        employeeId: { in: people.map((p) => p.id) },
        kind: 'TERMINATION',
      },
      select: { employeeId: true },
    });
    const done = new Set(have.map((c) => c.employeeId));
    return {
      items: people
        .filter((p) => !done.has(p.id))
        .map((p) => ({
          employeeId: p.id,
          name: `${p.firstName} ${p.lastName}`.trim(),
          terminationDate: p.terminationDate,
        })),
    };
  }

  // ------------------------------------------------------------- the acts

  async open(user: AuthenticatedUser, dto: OpenClearanceDto) {
    const employee = await this.prisma.employee.findFirst({
      where: {
        tenantId: user.tenantId,
        id: dto.employeeId,
        isDeleted: false,
        AND: [
          employeeScopeWhere(user, SecurityPrivilege.READ) ?? { id: 'none' },
        ],
      },
      select: { id: true },
    });
    if (!employee) throw new NotFoundException('Employee not found.');
    const effectiveOn = new Date(
      `${dto.effectiveOn.slice(0, 10)}T00:00:00.000Z`,
    );
    if (Number.isNaN(effectiveOn.getTime())) {
      throw new BadRequestException(
        'Give the day the separation takes effect.',
      );
    }
    const separationKey = `${dto.kind}:${effectiveOn.toISOString().slice(0, 10)}`;

    const [assignments, requests] = await Promise.all([
      this.prisma.workAssetAssignment.findMany({
        where: {
          tenantId: user.tenantId,
          assigneeKind: WorkAssetAssigneeKind.EMPLOYEE,
          assigneeId: employee.id,
          endsAt: null,
          asset: { tenantId: user.tenantId },
        },
        select: { id: true, asset: { select: { key: true, name: true } } },
      }),
      this.prisma.accessRequest.findMany({
        where: {
          tenantId: user.tenantId,
          employeeId: employee.id,
          status: { in: LIVE_ACCESS },
        },
        select: { id: true, resource: { select: { key: true, name: true } } },
      }),
    ]);

    let created = false;
    let added = 0;
    const caseId = await this.prisma.$transaction(async (tx) => {
      let row = await tx.clearanceCase.findUnique({
        where: {
          tenantId_employeeId_separationKey: {
            tenantId: user.tenantId,
            employeeId: employee.id,
            separationKey,
          },
        },
        select: { id: true },
      });
      if (!row) {
        row = await tx.clearanceCase.create({
          data: {
            tenantId: user.tenantId,
            employeeId: employee.id,
            kind: dto.kind,
            effectiveOn,
            separationKey,
            openedById: user.userId,
          },
          select: { id: true },
        });
        created = true;
      }
      const wanted = [
        ...assignments.map((a) => ({
          kind: ClearanceItemKind.ASSET,
          sourceId: a.id,
          label: `${a.asset.name} (${a.asset.key})`,
        })),
        ...requests.map((r) => ({
          kind: ClearanceItemKind.ACCESS,
          sourceId: r.id,
          label: r.resource.name,
        })),
      ];
      const made = await tx.clearanceItem.createMany({
        data: wanted.map((w) => ({
          tenantId: user.tenantId,
          caseId: row.id,
          ...w,
        })),
        skipDuplicates: true,
      });
      added = made.count;
      if (created || added > 0) {
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: created ? AUDIT.OPENED : AUDIT.ITEMS_ADDED,
            entityType: 'ClearanceCase',
            entityId: row.id,
            beforeSnapshot: null,
            afterSnapshot: { separationKey, itemsAdded: added },
          },
          tx,
        );
      }
      return row.id;
    });
    return this.view(user, caseId);
  }

  async waive(
    user: AuthenticatedUser,
    caseId: string,
    itemId: string,
    dto: WaiveClearanceItemDto,
  ) {
    const row = await this.prisma.clearanceCase.findFirst({
      where: { id: caseId, tenantId: user.tenantId },
      select: { id: true, employeeId: true, status: true },
    });
    const visible = await this.visibleWhere(user);
    const seen = row
      ? await this.prisma.clearanceCase.findFirst({
          where: { AND: [visible, { id: caseId }] },
          select: { id: true },
        })
      : null;
    if (!row || !seen) throw new NotFoundException('Clearance case not found.');
    const me = await this.me(user);
    if (me && me.id === row.employeeId) {
      throw new ForbiddenException('You cannot waive your own clearance.');
    }
    if (!this.wide(user, SecurityPrivilege.APPROVE)) {
      throw new ForbiddenException(
        'Only HR or an administrator may waive an item.',
      );
    }
    if (row.status !== ClearanceCaseStatus.OPEN) {
      throw new ConflictException({
        code: 'CLEARANCE_CASE_COMPLETE',
        message: 'This clearance is already complete.',
      });
    }
    const item = await this.prisma.clearanceItem.findFirst({
      where: { id: itemId, caseId, tenantId: user.tenantId },
      select: { id: true, label: true },
    });
    if (!item) throw new NotFoundException('Clearance item not found.');
    const reason = dto.reason.trim();
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.clearanceException.create({
          data: {
            tenantId: user.tenantId,
            itemId: item.id,
            reason,
            waivedById: user.userId,
          },
        });
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.WAIVED,
            entityType: 'ClearanceItem',
            entityId: item.id,
            beforeSnapshot: { waived: false },
            afterSnapshot: { waived: true, reason, label: item.label },
          },
          tx,
        );
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'CLEARANCE_ITEM_ALREADY_WAIVED',
          message: 'This item has already been waived.',
        });
      }
      throw error;
    }
    return this.view(user, caseId);
  }

  async complete(user: AuthenticatedUser, caseId: string) {
    const before = await this.detail(user, caseId);
    if (before.status === ClearanceCaseStatus.COMPLETE) return before;
    if (!before.can.complete) {
      throw new ForbiddenException(
        'Only HR or an administrator finishes clearance.',
      );
    }
    if (!before.ready) {
      throw new ConflictException({
        code: 'CLEARANCE_INCOMPLETE',
        message: `${before.openItems} item${before.openItems === 1 ? ' is' : 's are'} still open: ${before.items
          .filter((i) => i.state === 'OPEN')
          .map((i) => i.label)
          .join(', ')}.`,
      });
    }
    const row = await this.prisma.clearanceCase.findFirstOrThrow({
      where: { id: caseId, tenantId: user.tenantId },
      select: { employeeId: true, openedById: true, kind: true },
    });
    const leaver = await this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, id: row.employeeId },
      select: { managerEmployeeId: true },
    });
    const manager = leaver?.managerEmployeeId
      ? await this.prisma.employee.findFirst({
          where: { tenantId: user.tenantId, id: leaver.managerEmployeeId },
          select: { userId: true },
        })
      : null;
    const recipientUserIds = [
      ...new Set(
        [row.openedById, manager?.userId].filter(
          (id): id is string => !!id && id !== user.userId,
        ),
      ),
    ];
    const event = buildWiredWorkflowEvent('CLEARANCE_COMPLETED', {
      tenantId: user.tenantId,
      actorUserId: user.userId,
      relatedEntityId: caseId,
      relatedRecordNumber: before.employeeName ?? undefined,
      transitionId: workflowTransitionId('clearance-completed', caseId),
      metadata: {
        recipientUserIds,
        message: `Clearance for ${before.employeeName ?? 'a colleague'} is complete.`,
        targetUrl: '/work/clearance',
      },
    });
    let enqueued = false;
    let won = false;
    await this.prisma.$transaction(async (tx) => {
      const moved = await tx.clearanceCase.updateMany({
        where: {
          id: caseId,
          tenantId: user.tenantId,
          status: ClearanceCaseStatus.OPEN,
        },
        data: {
          status: ClearanceCaseStatus.COMPLETE,
          completedAt: new Date(),
          completedById: user.userId,
        },
      });
      if (moved.count !== 1) return;
      won = true;
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.COMPLETED,
          entityType: 'ClearanceCase',
          entityId: caseId,
          beforeSnapshot: { status: ClearanceCaseStatus.OPEN },
          afterSnapshot: {
            status: ClearanceCaseStatus.COMPLETE,
            waivedItems: before.items.filter((i) => i.state === 'WAIVED')
              .length,
          },
        },
        tx,
      );
      if (recipientUserIds.length) {
        enqueued = await this.notifications.enqueueWorkflowEventInTransaction(
          tx,
          event,
        );
      }
    });
    if (won && recipientUserIds.length) {
      await this.notifications.emit({ ...event, workflowEnqueued: enqueued });
    }
    return this.view(user, caseId);
  }
}
