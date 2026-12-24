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
  WorkAssetAssigneeKind,
  WorkAssetAssignmentEnd,
  WorkAssetCondition,
  WorkAssetKind,
  WorkAssetMaintenanceStatus,
  WorkAssetMaintenanceType,
  WorkAssetStatus,
} from '@prisma/client';
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { employeeScopeWhere } from '../../common/security/employee-scope';
import { resolveEffectiveAccessLevel } from '../../common/security/rbac-query-scope';
import { AuditService } from '../audit/audit.service';
import type {
  AssignWorkAssetDto,
  CompleteWorkAssetMaintenanceDto,
  CreateWorkAssetDto,
  CreateWorkAssetMaintenanceDto,
  EndWorkAssetAssignmentDto,
  ListWorkAssetMaintenanceDto,
  ListWorkAssetsDto,
  ReturnWorkAssetDto,
  TransferWorkAssetDto,
  UpdateWorkAssetDto,
  UpdateWorkAssetMaintenanceDto,
} from './dto/work-asset.dto';

/*
 * DP-MASTER WP-38.S3 residual. The lightweight reusable asset register.
 *
 *   - One register, many readers: downtime, assignment and maintenance all point at the
 *     same WorkAsset row. Nothing else is modelled - no lending, barcodes, depreciation
 *     or procurement.
 *   - Nothing is deleted. An asset is RETIRED (and takes nothing new), an assignment is
 *     ENDED, a maintenance record is COMPLETED (then immutable) or VOIDED with a reason.
 *   - At most one OPEN assignment per asset, held by a partial unique index; the service
 *     checks first for a clear 409 and maps the index violation for the concurrent case.
 *   - The register is tenant data, readable by whoever holds the downtime read key. The
 *     one personal thing in it is WHO an asset is assigned to or owned by: an employee's
 *     name is shown only to a caller whose access level on employees reaches them.
 */
const AUDIT = {
  CREATED: 'WORK_ASSET_CREATED',
  UPDATED: 'WORK_ASSET_UPDATED',
  RETIRED: 'WORK_ASSET_RETIRED',
  ASSIGNED: 'WORK_ASSET_ASSIGNED',
  ASSIGNMENT_ENDED: 'WORK_ASSET_ASSIGNMENT_ENDED',
  RETURNED: 'WORK_ASSET_RETURNED',
  TRANSFERRED: 'WORK_ASSET_TRANSFERRED',
  MAINT_RECORDED: 'WORK_ASSET_MAINTENANCE_RECORDED',
  MAINT_UPDATED: 'WORK_ASSET_MAINTENANCE_UPDATED',
  MAINT_COMPLETED: 'WORK_ASSET_MAINTENANCE_COMPLETED',
  MAINT_VOIDED: 'WORK_ASSET_MAINTENANCE_VOIDED',
} as const;

const ASSET_SELECT = {
  id: true,
  key: true,
  name: true,
  category: true,
  description: true,
  status: true,
  locationId: true,
  ownerEmployeeId: true,
  retiredAt: true,
  retireReason: true,
  kind: true,
  serialNumber: true,
  condition: true,
  purchaseDate: true,
  warrantyExpiresOn: true,
  // The cost group. Present() strips it unless the caller holds work-asset-costs.read,
  // and the audit snapshot never carries it, so there is exactly one place it can leak.
  purchaseCost: true,
  currencyCode: true,
  supplier: true,
  version: true,
  createdAt: true,
} satisfies Prisma.WorkAssetSelect;

const COST_FIELDS = ['purchaseCost', 'currencyCode', 'supplier'] as const;

const ASSIGNMENT_SELECT = {
  id: true,
  assetId: true,
  assigneeKind: true,
  assigneeId: true,
  startsAt: true,
  endsAt: true,
  note: true,
  issuedCondition: true,
  returnedCondition: true,
  returnNote: true,
  endReason: true,
  transferFromId: true,
  acknowledgedAt: true,
  returnRequestedAt: true,
  returnRequestNote: true,
  createdAt: true,
} satisfies Prisma.WorkAssetAssignmentSelect;

const MAINT_SELECT = {
  id: true,
  assetId: true,
  type: true,
  status: true,
  plannedFor: true,
  performedAt: true,
  performedByEmployeeId: true,
  notes: true,
  downtimeEventId: true,
  voidedAt: true,
  voidReason: true,
  version: true,
  createdAt: true,
} satisfies Prisma.WorkAssetMaintenanceSelect;

type Asset = Prisma.WorkAssetGetPayload<{ select: typeof ASSET_SELECT }>;
type Assignment = Prisma.WorkAssetAssignmentGetPayload<{
  select: typeof ASSIGNMENT_SELECT;
}>;
type Maintenance = Prisma.WorkAssetMaintenanceGetPayload<{
  select: typeof MAINT_SELECT;
}>;

function problem(code: string, message: string): never {
  throw new BadRequestException({ code, message });
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

@Injectable()
export class WorkAssetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /* ---------- shared helpers ---------- */

  private async reachableEmployees(user: AuthenticatedUser, ids: string[]) {
    const wanted = [...new Set(ids)];
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    if (scope === null || !wanted.length) return new Map<string, string>();
    const rows = await this.prisma.employee.findMany({
      where: {
        AND: [
          { tenantId: user.tenantId, isDeleted: false, id: { in: wanted } },
          scope,
        ],
      },
      select: { id: true, firstName: true, lastName: true },
    });
    return new Map(
      rows.map((r) => [r.id, `${r.firstName} ${r.lastName}`.trim()]),
    );
  }

  private async assertEmployee(user: AuthenticatedUser, id: string) {
    const reach = await this.reachableEmployees(user, [id]);
    if (!reach.has(id)) {
      problem('WORK_ASSET_EMPLOYEE_INVALID', 'That person was not found.');
    }
  }

  private async assertLocation(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.location.findFirst({
      where: { id, tenantId: user.tenantId },
      select: { id: true },
    });
    if (!row) problem('WORK_ASSET_LOCATION_INVALID', 'Site not found.');
  }

  /* ---------- who sees what (WP-14.S1) ---------- */

  /**
   * An account whose READ on the register is SELF is an employee looking at their own
   * kit: they see only assets they hold now. Anything wider reads the whole register.
   */
  private async viewer(user: AuthenticatedUser, forceMine = false) {
    const level = resolveEffectiveAccessLevel(
      user,
      ENTITY_KEYS.WORK_ASSETS,
      SecurityPrivilege.READ,
    );
    if (level === SecurityAccessLevel.NONE) {
      throw new ForbiddenException('You cannot read the asset register.');
    }
    if (level !== SecurityAccessLevel.SELF && !forceMine) {
      return { selfOnly: false as const, employeeId: null };
    }
    const me = await this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, userId: user.userId, isDeleted: false },
      select: { id: true },
    });
    return {
      selfOnly: level === SecurityAccessLevel.SELF,
      employeeId: me?.id ?? null,
    };
  }

  private heldBy(user: AuthenticatedUser, employeeId: string | null) {
    return {
      assignments: {
        some: {
          tenantId: user.tenantId,
          assigneeKind: WorkAssetAssigneeKind.EMPLOYEE,
          assigneeId: employeeId ?? '00000000-0000-0000-0000-000000000000',
          endsAt: null,
        },
      },
    } satisfies Prisma.WorkAssetWhereInput;
  }

  private canSeeCosts(user: AuthenticatedUser) {
    return (
      resolveEffectiveAccessLevel(
        user,
        ENTITY_KEYS.WORK_ASSET_COSTS,
        SecurityPrivilege.READ,
      ) !== SecurityAccessLevel.NONE
    );
  }

  private assertCostWrite(
    user: AuthenticatedUser,
    dto: {
      purchaseCost?: number;
      currencyCode?: string;
      supplier?: string;
    },
  ) {
    if (
      dto.purchaseCost === undefined &&
      dto.currencyCode === undefined &&
      dto.supplier === undefined
    ) {
      return false;
    }
    const level = resolveEffectiveAccessLevel(
      user,
      ENTITY_KEYS.WORK_ASSET_COSTS,
      SecurityPrivilege.WRITE,
    );
    if (level === SecurityAccessLevel.NONE) {
      throw new ForbiddenException(
        'You cannot record purchase cost on an asset.',
      );
    }
    return true;
  }

  /** The audit trail never carries a cost value; it records that one changed. */
  private auditShape(asset: Asset, costChanged = false) {
    const copy: Record<string, unknown> = { ...asset };
    for (const field of COST_FIELDS) delete copy[field];
    return costChanged ? { ...copy, costChanged: true } : copy;
  }

  private async assertSerialFree(
    user: AuthenticatedUser,
    serialNumber: string,
    exceptId?: string,
  ) {
    const clash = await this.prisma.workAsset.findFirst({
      where: {
        tenantId: user.tenantId,
        serialNumber,
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clash) {
      throw new ConflictException({
        code: 'WORK_ASSET_SERIAL_TAKEN',
        message: 'An asset with that serial number already exists.',
      });
    }
  }

  /** The one place an asset is loaded for a write: tenant-scoped, 404 otherwise. */
  private async loadAsset(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.workAsset.findFirst({
      where: { id, tenantId: user.tenantId },
      select: ASSET_SELECT,
    });
    if (!row) throw new NotFoundException('Asset was not found.');
    return row;
  }

  private assertActive(asset: Asset) {
    if (asset.status !== WorkAssetStatus.ACTIVE) {
      throw new ConflictException({
        code: 'WORK_ASSET_RETIRED',
        message: 'A retired asset takes nothing new.',
      });
    }
  }

  /** Cost fields are dropped (not nulled) for a caller without the financial privilege. */
  private withoutCosts(row: Asset, keep: boolean) {
    if (keep) {
      return {
        ...row,
        purchaseCost: row.purchaseCost ? row.purchaseCost.toString() : null,
      };
    }
    const {
      purchaseCost: _cost,
      currencyCode: _currency,
      supplier: _supplier,
      ...rest
    } = row;
    void _cost;
    void _currency;
    void _supplier;
    return rest;
  }

  private async presentAssets(user: AuthenticatedUser, rows: Asset[]) {
    const owners = await this.reachableEmployees(
      user,
      rows.flatMap((r) => (r.ownerEmployeeId ? [r.ownerEmployeeId] : [])),
    );
    const locationIds = [
      ...new Set(rows.map((r) => r.locationId).filter((x): x is string => !!x)),
    ];
    const locations = locationIds.length
      ? await this.prisma.location.findMany({
          where: { tenantId: user.tenantId, id: { in: locationIds } },
          select: { id: true, name: true },
        })
      : [];
    const locationName = new Map(locations.map((l) => [l.id, l.name]));
    const open = rows.length
      ? await this.prisma.workAssetAssignment.findMany({
          where: {
            tenantId: user.tenantId,
            assetId: { in: rows.map((r) => r.id) },
            endsAt: null,
          },
          select: ASSIGNMENT_SELECT,
        })
      : [];
    const presentedOpen = new Map(
      (await this.presentAssignments(user, open)).map((a) => [a.assetId, a]),
    );
    const costs = this.canSeeCosts(user);
    return rows.map((row) => ({
      ...this.withoutCosts(row, costs),
      ownerEmployeeId:
        row.ownerEmployeeId && owners.has(row.ownerEmployeeId)
          ? row.ownerEmployeeId
          : null,
      locationName: row.locationId
        ? (locationName.get(row.locationId) ?? null)
        : null,
      ownerName: row.ownerEmployeeId
        ? (owners.get(row.ownerEmployeeId) ?? null)
        : null,
      ownerHidden: !!row.ownerEmployeeId && !owners.has(row.ownerEmployeeId),
      currentAssignment: presentedOpen.get(row.id) ?? null,
    }));
  }

  private async presentAssignments(
    user: AuthenticatedUser,
    rows: Assignment[],
  ) {
    const ids = (kind: WorkAssetAssigneeKind) =>
      rows.filter((r) => r.assigneeKind === kind).map((r) => r.assigneeId);
    const people = await this.reachableEmployees(
      user,
      ids(WorkAssetAssigneeKind.EMPLOYEE),
    );
    const teams = ids(WorkAssetAssigneeKind.TEAM).length
      ? await this.prisma.team.findMany({
          where: {
            tenantId: user.tenantId,
            id: { in: ids(WorkAssetAssigneeKind.TEAM) },
          },
          select: { id: true, name: true },
        })
      : [];
    const sites = ids(WorkAssetAssigneeKind.LOCATION).length
      ? await this.prisma.location.findMany({
          where: {
            tenantId: user.tenantId,
            id: { in: ids(WorkAssetAssigneeKind.LOCATION) },
          },
          select: { id: true, name: true },
        })
      : [];
    const teamName = new Map(teams.map((t) => [t.id, t.name]));
    const siteName = new Map(sites.map((s) => [s.id, s.name]));
    return rows.map((row) => {
      const name =
        row.assigneeKind === WorkAssetAssigneeKind.EMPLOYEE
          ? (people.get(row.assigneeId) ?? null)
          : row.assigneeKind === WorkAssetAssigneeKind.TEAM
            ? (teamName.get(row.assigneeId) ?? null)
            : (siteName.get(row.assigneeId) ?? null);
      // An employee outside the caller's reach is counted as assigned, never named, and
      // their id is not returned.
      const hidden =
        row.assigneeKind === WorkAssetAssigneeKind.EMPLOYEE &&
        !people.has(row.assigneeId);
      return {
        ...row,
        assigneeId: hidden ? null : row.assigneeId,
        assigneeName: name,
        assigneeHidden: hidden,
        open: row.endsAt === null,
      };
    });
  }

  /* ---------- the register ---------- */

  async create(user: AuthenticatedUser, dto: CreateWorkAssetDto) {
    if (dto.locationId) await this.assertLocation(user, dto.locationId);
    if (dto.ownerEmployeeId) {
      await this.assertEmployee(user, dto.ownerEmployeeId);
    }
    const costChanged = this.assertCostWrite(user, dto);
    if (dto.serialNumber) await this.assertSerialFree(user, dto.serialNumber);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const created = await tx.workAsset.create({
          data: {
            tenantId: user.tenantId,
            key: dto.key.trim(),
            name: dto.name.trim(),
            category: dto.category?.trim() || null,
            description: dto.description?.trim() || null,
            locationId: dto.locationId ?? null,
            ownerEmployeeId: dto.ownerEmployeeId ?? null,
            kind: (dto.kind as WorkAssetKind | undefined) ?? null,
            serialNumber: dto.serialNumber?.trim() || null,
            condition:
              (dto.condition as WorkAssetCondition | undefined) ?? null,
            purchaseDate: dto.purchaseDate ? new Date(dto.purchaseDate) : null,
            warrantyExpiresOn: dto.warrantyExpiresOn
              ? new Date(dto.warrantyExpiresOn)
              : null,
            purchaseCost: dto.purchaseCost ?? null,
            currencyCode: dto.currencyCode ?? null,
            supplier: dto.supplier?.trim() || null,
            createdById: user.userId,
          },
          select: ASSET_SELECT,
        });
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.CREATED,
            entityType: 'WorkAsset',
            entityId: created.id,
            afterSnapshot: this.auditShape(created, costChanged),
          },
          tx,
        );
        return (await this.presentAssets(user, [created]))[0];
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        const keyTaken = await this.prisma.workAsset.findFirst({
          where: { tenantId: user.tenantId, key: dto.key.trim() },
          select: { id: true },
        });
        throw new ConflictException(
          keyTaken
            ? {
                code: 'WORK_ASSET_KEY_TAKEN',
                message: 'An asset with that key already exists.',
              }
            : {
                code: 'WORK_ASSET_SERIAL_TAKEN',
                message: 'An asset with that serial number already exists.',
              },
        );
      }
      throw error;
    }
  }

  async list(user: AuthenticatedUser, query: ListWorkAssetsDto) {
    const viewer = await this.viewer(user, query.mine === true);
    const where: Prisma.WorkAssetWhereInput = {
      tenantId: user.tenantId,
      ...(viewer.selfOnly || query.mine === true
        ? this.heldBy(user, viewer.employeeId)
        : {}),
      ...(query.kind ? { kind: query.kind as WorkAssetKind } : {}),
      ...(query.status ? { status: query.status as WorkAssetStatus } : {}),
      ...(query.category ? { category: query.category } : {}),
      ...(query.locationId ? { locationId: query.locationId } : {}),
      ...(query.q
        ? {
            OR: [
              { key: { contains: query.q, mode: 'insensitive' } },
              { name: { contains: query.q, mode: 'insensitive' } },
              { serialNumber: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.workAsset.findMany({
        where,
        select: ASSET_SELECT,
        orderBy: [{ key: 'asc' }],
        take: query.take ?? 50,
        skip: query.skip ?? 0,
      }),
      this.prisma.workAsset.count({ where }),
    ]);
    return { items: await this.presentAssets(user, rows), total };
  }

  async findOne(user: AuthenticatedUser, id: string) {
    const viewer = await this.viewer(user);
    if (viewer.selfOnly) {
      const mine = await this.prisma.workAsset.findFirst({
        where: {
          id,
          tenantId: user.tenantId,
          ...this.heldBy(user, viewer.employeeId),
        },
        select: { id: true },
      });
      if (!mine) throw new NotFoundException('Asset was not found.');
    }
    const row = await this.loadAsset(user, id);
    const [asset] = await this.presentAssets(user, [row]);
    const [downtimeEvents, plannedMaintenance] = await Promise.all([
      this.prisma.workDowntimeEvent.count({
        where: { tenantId: user.tenantId, assetId: id },
      }),
      this.prisma.workAssetMaintenance.count({
        where: {
          tenantId: user.tenantId,
          assetId: id,
          status: WorkAssetMaintenanceStatus.PLANNED,
        },
      }),
    ]);
    return { ...asset, downtimeEvents, plannedMaintenance };
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateWorkAssetDto) {
    const before = await this.loadAsset(user, id);
    this.assertActive(before);
    const {
      expectedVersion,
      name,
      category,
      description,
      locationId,
      ownerEmployeeId,
      kind,
      serialNumber,
      condition,
      purchaseDate,
      warrantyExpiresOn,
      purchaseCost,
      currencyCode,
      supplier,
    } = dto;
    if (
      [
        name,
        category,
        description,
        locationId,
        ownerEmployeeId,
        kind,
        serialNumber,
        condition,
        purchaseDate,
        warrantyExpiresOn,
        purchaseCost,
        currencyCode,
        supplier,
      ].every((field) => field === undefined)
    ) {
      problem('WORK_ASSET_NOTHING_TO_CHANGE', 'Nothing to change.');
    }
    if (expectedVersion !== undefined && expectedVersion !== before.version) {
      throw new ConflictException({
        code: 'WORK_ASSET_CHANGED',
        message: 'The asset changed while you were editing it. Reload.',
      });
    }
    const costChanged = this.assertCostWrite(user, dto);
    if (locationId) await this.assertLocation(user, locationId);
    if (ownerEmployeeId) {
      await this.assertEmployee(user, ownerEmployeeId);
    }
    if (serialNumber) await this.assertSerialFree(user, serialNumber, id);
    return this.prisma.$transaction(async (tx) => {
      const moved = await tx.workAsset.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          status: WorkAssetStatus.ACTIVE,
          version: before.version,
        },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.category !== undefined
            ? { category: dto.category.trim() || null }
            : {}),
          ...(dto.description !== undefined
            ? { description: dto.description.trim() || null }
            : {}),
          ...(dto.locationId !== undefined
            ? { locationId: dto.locationId }
            : {}),
          ...(dto.ownerEmployeeId !== undefined
            ? { ownerEmployeeId: dto.ownerEmployeeId }
            : {}),
          ...(kind !== undefined ? { kind: kind as WorkAssetKind } : {}),
          ...(serialNumber !== undefined
            ? { serialNumber: serialNumber?.trim() || null }
            : {}),
          ...(condition !== undefined
            ? { condition: condition as WorkAssetCondition }
            : {}),
          ...(purchaseDate !== undefined
            ? { purchaseDate: new Date(purchaseDate) }
            : {}),
          ...(warrantyExpiresOn !== undefined
            ? { warrantyExpiresOn: new Date(warrantyExpiresOn) }
            : {}),
          ...(purchaseCost !== undefined ? { purchaseCost } : {}),
          ...(currencyCode !== undefined ? { currencyCode } : {}),
          ...(supplier !== undefined
            ? { supplier: supplier.trim() || null }
            : {}),
          version: { increment: 1 },
        },
      });
      if (moved.count !== 1) {
        throw new ConflictException({
          code: 'WORK_ASSET_CHANGED',
          message: 'The asset changed while you were editing it. Reload.',
        });
      }
      const after = await tx.workAsset.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: ASSET_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.UPDATED,
          entityType: 'WorkAsset',
          entityId: id,
          beforeSnapshot: this.auditShape(before),
          afterSnapshot: this.auditShape(after, costChanged),
        },
        tx,
      );
      return (await this.presentAssets(user, [after]))[0];
    });
  }

  /** Retire: out of service for good. Closes an open assignment in the same step. */
  async retire(user: AuthenticatedUser, id: string, reason: string) {
    const before = await this.loadAsset(user, id);
    // Presented after the commit: the closed assignment is invisible outside the tx.
    const after = await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const moved = await tx.workAsset.updateMany({
        where: { id, tenantId: user.tenantId, status: WorkAssetStatus.ACTIVE },
        data: {
          status: WorkAssetStatus.RETIRED,
          retiredAt: now,
          retiredById: user.userId,
          retireReason: reason.trim(),
          version: { increment: 1 },
        },
      });
      if (moved.count !== 1) {
        throw new ConflictException({
          code: 'WORK_ASSET_RETIRED',
          message: 'This asset is already retired.',
        });
      }
      await tx.workAssetAssignment.updateMany({
        where: { tenantId: user.tenantId, assetId: id, endsAt: null },
        data: {
          endsAt: now,
          endedById: user.userId,
          endReason: WorkAssetAssignmentEnd.RETIRED,
        },
      });
      const after = await tx.workAsset.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: ASSET_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.RETIRED,
          entityType: 'WorkAsset',
          entityId: id,
          beforeSnapshot: { status: before.status },
          afterSnapshot: { status: after.status, retireReason: reason.trim() },
        },
        tx,
      );
      return after;
    });
    return (await this.presentAssets(user, [after]))[0];
  }

  /* ---------- assignments ---------- */

  async listAssignments(user: AuthenticatedUser, assetId: string) {
    const viewer = await this.viewer(user);
    if (viewer.selfOnly) {
      const mine = await this.prisma.workAsset.findFirst({
        where: {
          id: assetId,
          tenantId: user.tenantId,
          ...this.heldBy(user, viewer.employeeId),
        },
        select: { id: true },
      });
      if (!mine) throw new NotFoundException('Asset was not found.');
    }
    await this.loadAsset(user, assetId);
    const rows = await this.prisma.workAssetAssignment.findMany({
      where: {
        tenantId: user.tenantId,
        assetId,
        ...(viewer.selfOnly
          ? {
              assigneeKind: WorkAssetAssigneeKind.EMPLOYEE,
              assigneeId:
                viewer.employeeId ?? '00000000-0000-0000-0000-000000000000',
            }
          : {}),
      },
      select: ASSIGNMENT_SELECT,
      orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
      take: 200,
    });
    return { items: await this.presentAssignments(user, rows) };
  }

  async assign(
    user: AuthenticatedUser,
    assetId: string,
    dto: AssignWorkAssetDto,
  ) {
    const asset = await this.loadAsset(user, assetId);
    this.assertActive(asset);
    const kind = dto.assigneeKind as WorkAssetAssigneeKind;
    await this.assertAssignee(user, kind, dto.assigneeId);
    const startsAt = dto.startsAt ? new Date(dto.startsAt) : new Date();
    const open = await this.prisma.workAssetAssignment.findFirst({
      where: { tenantId: user.tenantId, assetId, endsAt: null },
      select: { id: true },
    });
    if (open) this.openAssignmentConflict();
    // History never overlaps: a new assignment starts no earlier than the last one ended.
    const last = await this.prisma.workAssetAssignment.findFirst({
      where: { tenantId: user.tenantId, assetId, endsAt: { not: null } },
      orderBy: { endsAt: 'desc' },
      select: { endsAt: true },
    });
    if (last?.endsAt && startsAt < last.endsAt) {
      problem(
        'WORK_ASSET_ASSIGNMENT_OVERLAP',
        'An assignment cannot start before the previous one ended.',
      );
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const created = await tx.workAssetAssignment.create({
          data: {
            tenantId: user.tenantId,
            assetId,
            assigneeKind: kind,
            assigneeId: dto.assigneeId,
            startsAt,
            note: dto.note?.trim() || null,
            issuedCondition:
              (dto.condition as WorkAssetCondition | undefined) ??
              asset.condition ??
              null,
            assignedById: user.userId,
          },
          select: ASSIGNMENT_SELECT,
        });
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.ASSIGNED,
            entityType: 'WorkAssetAssignment',
            entityId: created.id,
            afterSnapshot: { ...created },
          },
          tx,
        );
        return (await this.presentAssignments(user, [created]))[0];
      });
    } catch (error) {
      // The partial unique index: two concurrent assigns, one wins.
      if (isUniqueViolation(error)) this.openAssignmentConflict();
      throw error;
    }
  }

  /**
   * Take the asset back: the open assignment ends, the condition handed in is recorded on
   * the assignment AND becomes the asset's current condition. A pending return request is
   * simply closed with the row. Not assigned means 409, never a silent no-op.
   */
  async returnAsset(
    user: AuthenticatedUser,
    assetId: string,
    dto: ReturnWorkAssetDto,
  ) {
    const asset = await this.loadAsset(user, assetId);
    const open = await this.prisma.workAssetAssignment.findFirst({
      where: { tenantId: user.tenantId, assetId, endsAt: null },
      select: ASSIGNMENT_SELECT,
    });
    if (!open) this.notAssignedConflict();
    this.assertExpectedHolder(open.id, dto.expectedAssignmentId);
    const endsAt = new Date();
    if (!(endsAt > open.startsAt)) {
      problem(
        'WORK_ASSET_ASSIGNMENT_PERIOD_INVALID',
        'An assignment must end after it starts.',
      );
    }
    const condition = dto.condition as WorkAssetCondition;
    const note = dto.note?.trim() || null;
    const after = await this.prisma.$transaction(async (tx) => {
      const moved = await tx.workAssetAssignment.updateMany({
        where: { id: open.id, assetId, tenantId: user.tenantId, endsAt: null },
        data: {
          endsAt,
          endedById: user.userId,
          endReason: WorkAssetAssignmentEnd.RETURNED,
          returnedCondition: condition,
          returnNote: note,
        },
      });
      if (moved.count !== 1) this.notAssignedConflict();
      await tx.workAsset.updateMany({
        where: { id: assetId, tenantId: user.tenantId },
        data: { condition, version: { increment: 1 } },
      });
      const row = await tx.workAssetAssignment.findFirstOrThrow({
        where: { id: open.id, tenantId: user.tenantId },
        select: ASSIGNMENT_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.RETURNED,
          entityType: 'WorkAssetAssignment',
          entityId: open.id,
          beforeSnapshot: {
            endsAt: null,
            assetCondition: asset.condition,
          },
          afterSnapshot: {
            endsAt: row.endsAt,
            endReason: row.endReason,
            returnedCondition: row.returnedCondition,
            returnNote: row.returnNote,
          },
        },
        tx,
      );
      return row;
    });
    return (await this.presentAssignments(user, [after]))[0];
  }

  /**
   * Hand the asset to another person, team or site in one step: the holder's assignment
   * ends (TRANSFERRED) and the next begins at the same instant, linked back to it. Two
   * concurrent transfers cannot both close the same row, and the partial unique index
   * stops a second open row, so exactly one wins.
   */
  async transfer(
    user: AuthenticatedUser,
    assetId: string,
    dto: TransferWorkAssetDto,
  ) {
    const asset = await this.loadAsset(user, assetId);
    this.assertActive(asset);
    const kind = dto.assigneeKind as WorkAssetAssigneeKind;
    await this.assertAssignee(user, kind, dto.assigneeId);
    const open = await this.prisma.workAssetAssignment.findFirst({
      where: { tenantId: user.tenantId, assetId, endsAt: null },
      select: ASSIGNMENT_SELECT,
    });
    if (!open) this.notAssignedConflict();
    this.assertExpectedHolder(open.id, dto.expectedAssignmentId);
    if (open.assigneeKind === kind && open.assigneeId === dto.assigneeId) {
      problem(
        'WORK_ASSET_TRANSFER_SAME_HOLDER',
        'It is already with that holder.',
      );
    }
    const at = new Date();
    if (!(at > open.startsAt)) {
      problem(
        'WORK_ASSET_ASSIGNMENT_PERIOD_INVALID',
        'An assignment must end after it starts.',
      );
    }
    const condition = dto.condition as WorkAssetCondition;
    const note = dto.note?.trim() || null;
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const moved = await tx.workAssetAssignment.updateMany({
          where: {
            id: open.id,
            assetId,
            tenantId: user.tenantId,
            endsAt: null,
          },
          data: {
            endsAt: at,
            endedById: user.userId,
            endReason: WorkAssetAssignmentEnd.TRANSFERRED,
            returnedCondition: condition,
            returnNote: note,
          },
        });
        if (moved.count !== 1) this.openAssignmentConflict();
        await tx.workAsset.updateMany({
          where: { id: assetId, tenantId: user.tenantId },
          data: { condition, version: { increment: 1 } },
        });
        const next = await tx.workAssetAssignment.create({
          data: {
            tenantId: user.tenantId,
            assetId,
            assigneeKind: kind,
            assigneeId: dto.assigneeId,
            startsAt: at,
            note,
            issuedCondition: condition,
            transferFromId: open.id,
            assignedById: user.userId,
          },
          select: ASSIGNMENT_SELECT,
        });
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.TRANSFERRED,
            entityType: 'WorkAssetAssignment',
            entityId: next.id,
            beforeSnapshot: {
              assignmentId: open.id,
              assigneeKind: open.assigneeKind,
              assigneeId: open.assigneeId,
            },
            afterSnapshot: {
              assignmentId: next.id,
              assigneeKind: next.assigneeKind,
              assigneeId: next.assigneeId,
              transferFromId: open.id,
              condition,
            },
          },
          tx,
        );
        return next;
      });
      return (await this.presentAssignments(user, [created]))[0];
    } catch (error) {
      if (isUniqueViolation(error)) this.openAssignmentConflict();
      throw error;
    }
  }

  private assertExpectedHolder(openId: string, expected: string | undefined) {
    if (expected !== undefined && expected !== openId) {
      throw new ConflictException({
        code: 'WORK_ASSET_HOLDER_CHANGED',
        message: 'Someone else moved this asset first. Reload.',
      });
    }
  }

  private notAssignedConflict(): never {
    throw new ConflictException({
      code: 'WORK_ASSET_NOT_ASSIGNED',
      message: 'This asset has no open assignment.',
    });
  }

  private async assertAssignee(
    user: AuthenticatedUser,
    kind: WorkAssetAssigneeKind,
    assigneeId: string,
  ) {
    if (kind === WorkAssetAssigneeKind.EMPLOYEE) {
      await this.assertEmployee(user, assigneeId);
    } else if (kind === WorkAssetAssigneeKind.TEAM) {
      const team = await this.prisma.team.findFirst({
        where: { id: assigneeId, tenantId: user.tenantId },
        select: { id: true },
      });
      if (!team) problem('WORK_ASSET_ASSIGNEE_INVALID', 'Team not found.');
    } else {
      await this.assertLocation(user, assigneeId);
    }
  }

  private openAssignmentConflict(): never {
    throw new ConflictException({
      code: 'WORK_ASSET_ASSIGNMENT_OPEN',
      message: 'This asset already has an open assignment. End it first.',
    });
  }

  async endAssignment(
    user: AuthenticatedUser,
    assetId: string,
    assignmentId: string,
    dto: EndWorkAssetAssignmentDto,
  ) {
    await this.loadAsset(user, assetId);
    const before = await this.prisma.workAssetAssignment.findFirst({
      where: { id: assignmentId, assetId, tenantId: user.tenantId },
      select: ASSIGNMENT_SELECT,
    });
    if (!before) throw new NotFoundException('Assignment was not found.');
    const endsAt = dto.endsAt ? new Date(dto.endsAt) : new Date();
    if (!(endsAt > before.startsAt)) {
      problem(
        'WORK_ASSET_ASSIGNMENT_PERIOD_INVALID',
        'An assignment must end after it starts.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const moved = await tx.workAssetAssignment.updateMany({
        where: {
          id: assignmentId,
          assetId,
          tenantId: user.tenantId,
          endsAt: null,
        },
        data: {
          endsAt,
          endedById: user.userId,
          endReason: WorkAssetAssignmentEnd.ENDED,
        },
      });
      if (moved.count !== 1) {
        throw new ConflictException({
          code: 'WORK_ASSET_ASSIGNMENT_CLOSED',
          message: 'This assignment has already ended.',
        });
      }
      const after = await tx.workAssetAssignment.findFirstOrThrow({
        where: { id: assignmentId, tenantId: user.tenantId },
        select: ASSIGNMENT_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.ASSIGNMENT_ENDED,
          entityType: 'WorkAssetAssignment',
          entityId: assignmentId,
          beforeSnapshot: { endsAt: before.endsAt },
          afterSnapshot: { endsAt: after.endsAt },
        },
        tx,
      );
      return (await this.presentAssignments(user, [after]))[0];
    });
  }

  /* ---------- maintenance ---------- */

  async listMaintenance(
    user: AuthenticatedUser,
    assetId: string,
    query: ListWorkAssetMaintenanceDto,
  ) {
    const viewer = await this.viewer(user);
    if (viewer.selfOnly) {
      throw new ForbiddenException(
        'Maintenance is for the people who keep the register.',
      );
    }
    await this.loadAsset(user, assetId);
    const rows = await this.prisma.workAssetMaintenance.findMany({
      where: {
        tenantId: user.tenantId,
        assetId,
        ...(query.status
          ? { status: query.status as WorkAssetMaintenanceStatus }
          : {}),
      },
      select: MAINT_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: 200,
    });
    return { items: await this.presentMaintenance(user, rows) };
  }

  private async presentMaintenance(
    user: AuthenticatedUser,
    rows: Maintenance[],
  ) {
    const people = await this.reachableEmployees(
      user,
      rows.flatMap((r) =>
        r.performedByEmployeeId ? [r.performedByEmployeeId] : [],
      ),
    );
    return rows.map((row) => {
      const who = row.performedByEmployeeId;
      const reach = !!who && people.has(who);
      return {
        ...row,
        performedByEmployeeId: reach ? who : null,
        performedByName: reach && who ? (people.get(who) ?? null) : null,
        performedByHidden: !!who && !reach,
      };
    });
  }

  private async loadMaintenance(
    user: AuthenticatedUser,
    assetId: string,
    id: string,
  ) {
    const row = await this.prisma.workAssetMaintenance.findFirst({
      where: { id, assetId, tenantId: user.tenantId },
      select: MAINT_SELECT,
    });
    if (!row) throw new NotFoundException('Maintenance record was not found.');
    return row;
  }

  private reloadMaintenance(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    id: string,
  ) {
    return tx.workAssetMaintenance.findFirstOrThrow({
      where: { id, tenantId: user.tenantId },
      select: MAINT_SELECT,
    });
  }

  private async checkDowntimeLink(
    user: AuthenticatedUser,
    assetId: string,
    downtimeEventId: string,
  ) {
    const event = await this.prisma.workDowntimeEvent.findFirst({
      where: { id: downtimeEventId, tenantId: user.tenantId, assetId },
      select: { id: true },
    });
    if (!event) {
      problem(
        'WORK_ASSET_DOWNTIME_INVALID',
        'That outage was not found on this asset.',
      );
    }
  }

  async recordMaintenance(
    user: AuthenticatedUser,
    assetId: string,
    dto: CreateWorkAssetMaintenanceDto,
  ) {
    const asset = await this.loadAsset(user, assetId);
    this.assertActive(asset);
    if (!dto.plannedFor && !dto.performedAt) {
      problem(
        'WORK_ASSET_MAINTENANCE_WHEN',
        'Give the planned date, or the date it was performed.',
      );
    }
    if (dto.performedByEmployeeId && !dto.performedAt) {
      problem(
        'WORK_ASSET_MAINTENANCE_PERFORMED_BY',
        'Who performed it is recorded when it is completed.',
      );
    }
    if (dto.performedByEmployeeId) {
      await this.assertEmployee(user, dto.performedByEmployeeId);
    }
    if (dto.downtimeEventId) {
      await this.checkDowntimeLink(user, assetId, dto.downtimeEventId);
    }
    const done = !!dto.performedAt;
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.workAssetMaintenance.create({
        data: {
          tenantId: user.tenantId,
          assetId,
          type: dto.type as WorkAssetMaintenanceType,
          status: done
            ? WorkAssetMaintenanceStatus.COMPLETED
            : WorkAssetMaintenanceStatus.PLANNED,
          plannedFor: dto.plannedFor ? new Date(dto.plannedFor) : null,
          performedAt: dto.performedAt ? new Date(dto.performedAt) : null,
          performedByEmployeeId: dto.performedByEmployeeId ?? null,
          notes: dto.notes?.trim() || null,
          downtimeEventId: dto.downtimeEventId ?? null,
          completedById: done ? user.userId : null,
          createdById: user.userId,
        },
        select: MAINT_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.MAINT_RECORDED,
          entityType: 'WorkAssetMaintenance',
          entityId: created.id,
          afterSnapshot: { ...created },
        },
        tx,
      );
      return (await this.presentMaintenance(user, [created]))[0];
    });
  }

  private assertPlanned(row: Maintenance) {
    if (row.status !== WorkAssetMaintenanceStatus.PLANNED) {
      throw new ConflictException({
        code: 'WORK_ASSET_MAINTENANCE_IMMUTABLE',
        message:
          'Only planned maintenance can change; void a completed record instead.',
      });
    }
  }

  async updateMaintenance(
    user: AuthenticatedUser,
    assetId: string,
    id: string,
    dto: UpdateWorkAssetMaintenanceDto,
  ) {
    await this.loadAsset(user, assetId);
    const before = await this.loadMaintenance(user, assetId, id);
    this.assertPlanned(before);
    if (dto.plannedFor === undefined && dto.notes === undefined) {
      problem('WORK_ASSET_NOTHING_TO_CHANGE', 'Nothing to change.');
    }
    return this.prisma.$transaction(async (tx) => {
      const moved = await tx.workAssetMaintenance.updateMany({
        where: {
          id,
          assetId,
          tenantId: user.tenantId,
          status: WorkAssetMaintenanceStatus.PLANNED,
          version: before.version,
        },
        data: {
          ...(dto.plannedFor !== undefined
            ? { plannedFor: new Date(dto.plannedFor) }
            : {}),
          ...(dto.notes !== undefined
            ? { notes: dto.notes.trim() || null }
            : {}),
          version: { increment: 1 },
        },
      });
      if (moved.count !== 1) {
        throw new ConflictException({
          code: 'WORK_ASSET_MAINTENANCE_CHANGED',
          message: 'The record changed while you were editing it. Reload.',
        });
      }
      const after = await this.reloadMaintenance(tx, user, id);
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.MAINT_UPDATED,
          entityType: 'WorkAssetMaintenance',
          entityId: id,
          beforeSnapshot: {
            plannedFor: before.plannedFor,
            notes: before.notes,
          },
          afterSnapshot: { plannedFor: after.plannedFor, notes: after.notes },
        },
        tx,
      );
      return (await this.presentMaintenance(user, [after]))[0];
    });
  }

  async completeMaintenance(
    user: AuthenticatedUser,
    assetId: string,
    id: string,
    dto: CompleteWorkAssetMaintenanceDto,
  ) {
    await this.loadAsset(user, assetId);
    const before = await this.loadMaintenance(user, assetId, id);
    this.assertPlanned(before);
    if (dto.performedByEmployeeId) {
      await this.assertEmployee(user, dto.performedByEmployeeId);
    }
    return this.prisma.$transaction(async (tx) => {
      const moved = await tx.workAssetMaintenance.updateMany({
        where: {
          id,
          assetId,
          tenantId: user.tenantId,
          status: WorkAssetMaintenanceStatus.PLANNED,
        },
        data: {
          status: WorkAssetMaintenanceStatus.COMPLETED,
          performedAt: new Date(dto.performedAt),
          performedByEmployeeId: dto.performedByEmployeeId ?? null,
          ...(dto.notes !== undefined
            ? { notes: dto.notes.trim() || null }
            : {}),
          completedById: user.userId,
          version: { increment: 1 },
        },
      });
      if (moved.count !== 1) {
        throw new ConflictException({
          code: 'WORK_ASSET_MAINTENANCE_IMMUTABLE',
          message: 'This record is no longer planned.',
        });
      }
      const after = await this.reloadMaintenance(tx, user, id);
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.MAINT_COMPLETED,
          entityType: 'WorkAssetMaintenance',
          entityId: id,
          beforeSnapshot: { status: before.status },
          afterSnapshot: {
            status: after.status,
            performedAt: after.performedAt,
          },
        },
        tx,
      );
      return (await this.presentMaintenance(user, [after]))[0];
    });
  }

  /** The only way to correct a record: void it with a reason. Never a delete. */
  async voidMaintenance(
    user: AuthenticatedUser,
    assetId: string,
    id: string,
    reason: string,
  ) {
    await this.loadAsset(user, assetId);
    const before = await this.loadMaintenance(user, assetId, id);
    return this.prisma.$transaction(async (tx) => {
      const moved = await tx.workAssetMaintenance.updateMany({
        where: {
          id,
          assetId,
          tenantId: user.tenantId,
          status: {
            in: [
              WorkAssetMaintenanceStatus.PLANNED,
              WorkAssetMaintenanceStatus.COMPLETED,
            ],
          },
        },
        data: {
          status: WorkAssetMaintenanceStatus.VOIDED,
          voidedAt: new Date(),
          voidedById: user.userId,
          voidReason: reason.trim(),
          version: { increment: 1 },
        },
      });
      if (moved.count !== 1) {
        throw new ConflictException({
          code: 'WORK_ASSET_MAINTENANCE_IMMUTABLE',
          message: 'This record is already voided.',
        });
      }
      const after = await this.reloadMaintenance(tx, user, id);
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.MAINT_VOIDED,
          entityType: 'WorkAssetMaintenance',
          entityId: id,
          beforeSnapshot: { status: before.status },
          afterSnapshot: { status: after.status, voidReason: after.voidReason },
        },
        tx,
      );
      return (await this.presentMaintenance(user, [after]))[0];
    });
  }
}
