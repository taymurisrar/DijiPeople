import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  SecurityAccessLevel,
  SecurityPrivilege,
  WorkAssetAssigneeKind,
} from '@prisma/client';
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { resolveEmployeeLabels } from '../../common/security/employee-labels';
import { resolveEffectiveAccessLevel } from '../../common/security/rbac-query-scope';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  buildWiredWorkflowEvent,
  workflowTransitionId,
} from '../workflows/workflow-registry';
import type {
  ListUnacknowledgedAssetsDto,
  RequestAssetReturnDto,
} from './dto/work-asset-holder.dto';

/*
 * DP-MASTER WP-14.S2. What the person holding an asset does with it: confirm they received
 * it, and ask for it to be collected. Both are about the holder's OWN open assignment and
 * nothing else, so there is no asset id the caller can name that reaches somebody else's:
 * the lookup is "my employee, open, on this asset", and anything else is a 404.
 *
 * The keeper side stays where it was: confirming the return is the existing return route,
 * which closes the assignment (and with it the request).
 */
const AUDIT = {
  ACKNOWLEDGED: 'WORK_ASSET_ACKNOWLEDGED',
  RETURN_REQUESTED: 'WORK_ASSET_RETURN_REQUESTED',
} as const;

const DEFAULT_UNACKNOWLEDGED_DAYS = 7;
const DAY_MS = 86_400_000;

@Injectable()
export class WorkAssetHolderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /** The caller's open assignment of this asset, or 404. Never someone else's. */
  private async myOpenAssignment(user: AuthenticatedUser, assetId: string) {
    const me = await this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, userId: user.userId, isDeleted: false },
      select: { id: true, managerEmployeeId: true },
    });
    const assignment = me
      ? await this.prisma.workAssetAssignment.findFirst({
          where: {
            tenantId: user.tenantId,
            assetId,
            assigneeKind: WorkAssetAssigneeKind.EMPLOYEE,
            assigneeId: me.id,
            endsAt: null,
            asset: { tenantId: user.tenantId, status: 'ACTIVE' },
          },
          select: {
            id: true,
            assignedById: true,
            acknowledgedAt: true,
            returnRequestedAt: true,
            asset: {
              select: {
                id: true,
                key: true,
                name: true,
                ownerEmployeeId: true,
              },
            },
          },
        })
      : null;
    if (!me || !assignment) {
      throw new NotFoundException('You do not hold that asset.');
    }
    return { me, assignment };
  }

  async acknowledge(user: AuthenticatedUser, assetId: string) {
    const { assignment } = await this.myOpenAssignment(user, assetId);
    if (assignment.acknowledgedAt) {
      throw new ConflictException({
        code: 'WORK_ASSET_ALREADY_ACKNOWLEDGED',
        message: 'You have already confirmed receiving this asset.',
      });
    }
    const at = new Date();
    await this.prisma.$transaction(async (tx) => {
      const moved = await tx.workAssetAssignment.updateMany({
        where: {
          id: assignment.id,
          tenantId: user.tenantId,
          endsAt: null,
          acknowledgedAt: null,
        },
        data: { acknowledgedAt: at, acknowledgedById: user.userId },
      });
      if (moved.count !== 1) {
        throw new ConflictException({
          code: 'WORK_ASSET_ALREADY_ACKNOWLEDGED',
          message: 'You have already confirmed receiving this asset.',
        });
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.ACKNOWLEDGED,
          entityType: 'WorkAssetAssignment',
          entityId: assignment.id,
          beforeSnapshot: { acknowledgedAt: null },
          afterSnapshot: { acknowledgedAt: at },
        },
        tx,
      );
    });
    return { assignmentId: assignment.id, acknowledgedAt: at };
  }

  /**
   * Ask for the asset to be collected. The request is a fact on the assignment and a
   * durable event to the people who keep it: the asset's owner, the issuer and the
   * holder's manager. The request and its enqueue commit together or not at all.
   */
  async requestReturn(
    user: AuthenticatedUser,
    assetId: string,
    dto: RequestAssetReturnDto,
  ) {
    const { me, assignment } = await this.myOpenAssignment(user, assetId);
    if (assignment.returnRequestedAt) {
      throw new ConflictException({
        code: 'WORK_ASSET_RETURN_ALREADY_REQUESTED',
        message: 'A return has already been requested for this asset.',
      });
    }
    const people = await this.prisma.employee.findMany({
      where: {
        tenantId: user.tenantId,
        id: {
          in: [me.managerEmployeeId, assignment.asset.ownerEmployeeId].filter(
            (id): id is string => !!id,
          ),
        },
      },
      select: { userId: true },
    });
    const recipientUserIds = [
      ...new Set(
        [...people.map((p) => p.userId), assignment.assignedById].filter(
          (id): id is string => !!id && id !== user.userId,
        ),
      ),
    ];
    const at = new Date();
    const note = dto.note?.trim() || null;
    const event = buildWiredWorkflowEvent('WORK_ASSET_RETURN_REQUESTED', {
      tenantId: user.tenantId,
      actorUserId: user.userId,
      relatedEntityId: assignment.id,
      relatedRecordNumber: assignment.asset.key,
      transitionId: workflowTransitionId('return-requested', assignment.id),
      metadata: {
        recipientUserIds,
        message: `${assignment.asset.name} (${assignment.asset.key}): the holder asked for it to be collected.`,
        targetUrl: '/work/assets',
      },
    });
    let enqueued = false;
    await this.prisma.$transaction(async (tx) => {
      const moved = await tx.workAssetAssignment.updateMany({
        where: {
          id: assignment.id,
          tenantId: user.tenantId,
          endsAt: null,
          returnRequestedAt: null,
        },
        data: {
          returnRequestedAt: at,
          returnRequestedById: user.userId,
          returnRequestNote: note,
        },
      });
      if (moved.count !== 1) {
        throw new ConflictException({
          code: 'WORK_ASSET_RETURN_ALREADY_REQUESTED',
          message: 'A return has already been requested for this asset.',
        });
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.RETURN_REQUESTED,
          entityType: 'WorkAssetAssignment',
          entityId: assignment.id,
          beforeSnapshot: { returnRequestedAt: null },
          afterSnapshot: { returnRequestedAt: at, returnRequestNote: note },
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
    if (recipientUserIds.length) {
      await this.notifications.emit({ ...event, workflowEnqueued: enqueued });
    }
    return {
      assignmentId: assignment.id,
      returnRequestedAt: at,
      notified: recipientUserIds.length,
    };
  }

  /**
   * Assets issued to a person that they have not confirmed after the keeper's period.
   * For the people who keep the register: an account that reads only its own assets has
   * no business listing other people's.
   */
  async unacknowledged(
    user: AuthenticatedUser,
    query: ListUnacknowledgedAssetsDto,
  ) {
    const level = resolveEffectiveAccessLevel(
      user,
      ENTITY_KEYS.WORK_ASSETS,
      SecurityPrivilege.MANAGE,
    );
    if (level === SecurityAccessLevel.NONE) {
      throw new ForbiddenException(
        'Unconfirmed assets are for the people who keep the register.',
      );
    }
    const days = query.olderThanDays ?? DEFAULT_UNACKNOWLEDGED_DAYS;
    const cutoff = new Date(Date.now() - days * DAY_MS);
    const where = {
      tenantId: user.tenantId,
      assigneeKind: WorkAssetAssigneeKind.EMPLOYEE,
      endsAt: null,
      acknowledgedAt: null,
      startsAt: { lte: cutoff },
      asset: { tenantId: user.tenantId, status: 'ACTIVE' as const },
    };
    const [rows, total] = await Promise.all([
      this.prisma.workAssetAssignment.findMany({
        where,
        select: {
          id: true,
          assigneeId: true,
          startsAt: true,
          asset: { select: { id: true, key: true, name: true } },
        },
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
        take: query.take ?? 50,
        skip: query.skip ?? 0,
      }),
      this.prisma.workAssetAssignment.count({ where }),
    ]);
    const labels = await resolveEmployeeLabels(
      this.prisma,
      user,
      rows.map((r) => r.assigneeId),
    );
    return {
      olderThanDays: days,
      total,
      items: rows.map((row) => {
        const label = labels.get(row.assigneeId);
        return {
          assignmentId: row.id,
          assetId: row.asset.id,
          assetKey: row.asset.key,
          assetName: row.asset.name,
          holderName: label?.name ?? null,
          holderHidden: !label,
          issuedAt: row.startsAt,
          daysSinceIssue: Math.floor(
            (Date.now() - row.startsAt.getTime()) / DAY_MS,
          ),
        };
      }),
    };
  }
}
