import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type {
  CreateAccessResourceDto,
  ListAccessResourcesDto,
  UpdateAccessResourceDto,
} from './dto/access.dto';

/*
 * DP-MASTER WP-14.S3. The access catalogue: what can be requested, who decides, who carries
 * it out. Readable by anyone who can request access (they pick from it); kept by the people
 * holding access-requests.manage. A resource is archived, never deleted, because requests and
 * their history point at it. Editing is compare-and-set on `version`.
 */
const AUDIT = {
  CREATED: 'ACCESS_RESOURCE_CREATED',
  UPDATED: 'ACCESS_RESOURCE_UPDATED',
  ARCHIVED: 'ACCESS_RESOURCE_ARCHIVED',
} as const;

const SELECT = {
  id: true,
  key: true,
  name: true,
  kind: true,
  description: true,
  ownerEmployeeId: true,
  provisionerEmployeeId: true,
  archivedAt: true,
  version: true,
  createdAt: true,
} satisfies Prisma.AccessResourceSelect;
type Row = Prisma.AccessResourceGetPayload<{ select: typeof SELECT }>;

@Injectable()
export class AccessResourcesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async present(tenantId: string, rows: Row[]) {
    const ids = rows.flatMap((r) =>
      [r.ownerEmployeeId, r.provisionerEmployeeId].filter(
        (id): id is string => !!id,
      ),
    );
    const people = await this.prisma.employee.findMany({
      where: { tenantId, id: { in: [...new Set(ids)] } },
      select: { id: true, firstName: true, lastName: true },
    });
    const name = new Map(
      people.map((p) => [p.id, `${p.firstName} ${p.lastName}`.trim()]),
    );
    return rows.map((r) => ({
      id: r.id,
      key: r.key,
      name: r.name,
      kind: r.kind,
      description: r.description,
      ownerEmployeeId: r.ownerEmployeeId,
      ownerName: r.ownerEmployeeId
        ? (name.get(r.ownerEmployeeId) ?? null)
        : null,
      provisionerEmployeeId: r.provisionerEmployeeId,
      provisionerName: r.provisionerEmployeeId
        ? (name.get(r.provisionerEmployeeId) ?? null)
        : null,
      archived: Boolean(r.archivedAt),
      version: r.version,
      createdAt: r.createdAt,
    }));
  }

  async list(user: AuthenticatedUser, query: ListAccessResourcesDto) {
    const where: Prisma.AccessResourceWhereInput = {
      tenantId: user.tenantId,
      ...(query.includeArchived ? {} : { archivedAt: null }),
      ...(query.kind ? { kind: query.kind } : {}),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: 'insensitive' } },
              { key: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.accessResource.findMany({
        where,
        select: SELECT,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: query.take ?? 50,
        skip: query.skip ?? 0,
      }),
      this.prisma.accessResource.count({ where }),
    ]);
    return { total, items: await this.present(user.tenantId, rows) };
  }

  private async load(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.accessResource.findFirst({
      where: { id, tenantId: user.tenantId },
      select: SELECT,
    });
    if (!row) throw new NotFoundException('Access resource not found.');
    return row;
  }

  async detail(user: AuthenticatedUser, id: string) {
    const [item] = await this.present(user.tenantId, [
      await this.load(user, id),
    ]);
    return item;
  }

  private async assertPeople(
    user: AuthenticatedUser,
    ids: Array<string | null | undefined>,
  ) {
    for (const id of ids) {
      if (!id) continue;
      const found = await this.prisma.employee.findFirst({
        where: { id, tenantId: user.tenantId, isDeleted: false },
        select: { id: true },
      });
      if (!found) {
        throw new BadRequestException({
          code: 'ACCESS_RESOURCE_PERSON_NOT_FOUND',
          message: 'The owner or provisioner is not an active employee.',
        });
      }
    }
  }

  async create(user: AuthenticatedUser, dto: CreateAccessResourceDto) {
    await this.assertPeople(user, [
      dto.ownerEmployeeId,
      dto.provisionerEmployeeId,
    ]);
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        const created = await tx.accessResource.create({
          data: {
            tenantId: user.tenantId,
            key: dto.key,
            name: dto.name,
            kind: dto.kind ?? 'APPLICATION',
            description: dto.description ?? null,
            ownerEmployeeId: dto.ownerEmployeeId ?? null,
            provisionerEmployeeId: dto.provisionerEmployeeId ?? null,
            createdById: user.userId,
          },
          select: { id: true },
        });
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.CREATED,
            entityType: 'AccessResource',
            entityId: created.id,
            beforeSnapshot: null,
            afterSnapshot: {
              key: dto.key,
              name: dto.name,
              ownerEmployeeId: dto.ownerEmployeeId ?? null,
              provisionerEmployeeId: dto.provisionerEmployeeId ?? null,
            },
          },
          tx,
        );
        return created.id;
      });
      return this.detail(user, id);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'ACCESS_RESOURCE_KEY_TAKEN',
          message: 'A resource with this code already exists.',
        });
      }
      throw error;
    }
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateAccessResourceDto,
  ) {
    const before = await this.load(user, id);
    if (before.archivedAt) {
      throw new ConflictException({
        code: 'ACCESS_RESOURCE_ARCHIVED',
        message: 'An archived resource cannot be edited.',
      });
    }
    await this.assertPeople(user, [
      dto.ownerEmployeeId,
      dto.provisionerEmployeeId,
    ]);
    const data: Prisma.AccessResourceUncheckedUpdateManyInput = {
      version: { increment: 1 },
    };
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.kind !== undefined) data.kind = dto.kind;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.ownerEmployeeId !== undefined)
      data.ownerEmployeeId = dto.ownerEmployeeId;
    if (dto.provisionerEmployeeId !== undefined) {
      data.provisionerEmployeeId = dto.provisionerEmployeeId;
    }
    await this.prisma.$transaction(async (tx) => {
      const moved = await tx.accessResource.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          archivedAt: null,
          version: dto.expectedVersion,
        },
        data,
      });
      if (moved.count !== 1) {
        throw new ConflictException({
          code: 'ACCESS_RESOURCE_CHANGED',
          message: 'This resource was changed by someone else; reload it.',
        });
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.UPDATED,
          entityType: 'AccessResource',
          entityId: id,
          beforeSnapshot: {
            name: before.name,
            kind: before.kind,
            ownerEmployeeId: before.ownerEmployeeId,
            provisionerEmployeeId: before.provisionerEmployeeId,
          },
          afterSnapshot: {
            name: dto.name ?? before.name,
            kind: dto.kind ?? before.kind,
            ownerEmployeeId:
              dto.ownerEmployeeId === undefined
                ? before.ownerEmployeeId
                : dto.ownerEmployeeId,
            provisionerEmployeeId:
              dto.provisionerEmployeeId === undefined
                ? before.provisionerEmployeeId
                : dto.provisionerEmployeeId,
          },
        },
        tx,
      );
    });
    return this.detail(user, id);
  }

  async archive(user: AuthenticatedUser, id: string) {
    const before = await this.load(user, id);
    if (before.archivedAt) return this.detail(user, id);
    const open = await this.prisma.accessRequest.count({
      where: {
        tenantId: user.tenantId,
        resourceId: id,
        status: {
          in: ['REQUESTED', 'APPROVED', 'PROVISION_PENDING', 'REVOKE_PENDING'],
        },
      },
    });
    if (open > 0) {
      throw new ConflictException({
        code: 'ACCESS_RESOURCE_HAS_OPEN_REQUESTS',
        message: 'Finish or cancel the open requests for this resource first.',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.accessResource.updateMany({
        where: { id, tenantId: user.tenantId, archivedAt: null },
        data: {
          archivedAt: new Date(),
          archivedById: user.userId,
          version: { increment: 1 },
        },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.ARCHIVED,
          entityType: 'AccessResource',
          entityId: id,
          beforeSnapshot: { archived: false },
          afterSnapshot: { archived: true },
        },
        tx,
      );
    });
    return this.detail(user, id);
  }
}
