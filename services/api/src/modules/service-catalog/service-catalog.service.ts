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
import { NotificationsService } from '../notifications/notifications.service';
import { ServiceCasesService } from '../service-cases/service-cases.service';
import type {
  CreateItemDto,
  CreateTypeDto,
  FormFieldDto,
  ListItemsDto,
  SubmitRequestDto,
  UpdateItemDto,
  UpdateTypeDto,
} from './service-catalog.dto';
import {
  answerProblems,
  formDefinitionProblem,
  matchesQuery,
  type FormField,
} from './service-catalog-rules';

/*
 * DP-MASTER WP-13.S4. The service catalogue: what a tenant offers its people to ask for, the kinds of
 * request under each offer, and the form each kind carries.
 *
 * service-catalog.manage (HR and the administrators) shapes the catalogue. Everyone else sees only
 * visible items and active types, on every path: the list, the single fetch and the search all share one
 * visibility filter, so a hidden item is not found, not matched by a search term and not requestable.
 * A request is the caller's own row, validated on the server against the form as it stands, with the
 * form and answers copied in so it reads the same after the type is edited. Fulfilment and routing are
 * WP-13.S5; a type names the SLA policy and workflow it will follow and this slice only records them.
 */
export const SERVICE_CATALOG_MANAGE_KEY = 'service-catalog.manage';

const AUDIT = {
  ITEM_CREATED: 'SERVICE_CATALOG_ITEM_CREATED',
  ITEM_UPDATED: 'SERVICE_CATALOG_ITEM_UPDATED',
  TYPE_CREATED: 'SERVICE_REQUEST_TYPE_CREATED',
  TYPE_UPDATED: 'SERVICE_REQUEST_TYPE_UPDATED',
  SUBMITTED: 'SERVICE_REQUEST_SUBMITTED',
  CANCELLED: 'SERVICE_REQUEST_CANCELLED',
} as const;

const TYPE_SELECT = {
  id: true,
  catalogItemId: true,
  name: true,
  description: true,
  formFields: true,
  slaPolicyId: true,
  workflowId: true,
  isActive: true,
  revision: true,
} satisfies Prisma.ServiceRequestTypeSelect;

const ITEM_SELECT = {
  id: true,
  name: true,
  description: true,
  category: true,
  sortOrder: true,
  isVisible: true,
  updatedAt: true,
  types: { select: TYPE_SELECT, orderBy: { name: 'asc' } },
} satisfies Prisma.ServiceCatalogItemSelect;
type ItemRow = Prisma.ServiceCatalogItemGetPayload<{
  select: typeof ITEM_SELECT;
}>;

const asFields = (value: Prisma.JsonValue): FormField[] =>
  Array.isArray(value) ? (value as unknown as FormField[]) : [];

const cleanFields = (fields: FormFieldDto[]): FormField[] =>
  fields.map((f) => ({
    key: f.key,
    label: f.label,
    type: f.type,
    required: f.required,
    ...(f.type === 'SELECT' ? { options: f.options ?? [] } : {}),
    ...(f.maxLength !== undefined ? { maxLength: f.maxLength } : {}),
  }));

@Injectable()
export class ServiceCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly cases: ServiceCasesService,
    private readonly notifications: NotificationsService,
  ) {}

  private notFound() {
    return new NotFoundException({
      code: 'SERVICE_CATALOG_NOT_FOUND',
      message: 'Not found.',
    });
  }

  private canManage(user: AuthenticatedUser) {
    return user.permissionKeys.includes(SERVICE_CATALOG_MANAGE_KEY);
  }

  /** The one definition of what an ordinary person may see: visible items and their active types. */
  private visibleItems(tenantId: string): Prisma.ServiceCatalogItemWhereInput {
    return { tenantId, isVisible: true };
  }

  private shapeItem(row: ItemRow, forManager: boolean) {
    const types = forManager ? row.types : row.types.filter((t) => t.isActive);
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      category: row.category,
      sortOrder: row.sortOrder,
      ...(forManager ? { isVisible: row.isVisible } : {}),
      types: types.map((t) => ({
        id: t.id,
        name: t.name,
        description: t.description,
        revision: t.revision,
        ...(forManager
          ? {
              isActive: t.isActive,
              formFields: asFields(t.formFields),
              slaPolicyId: t.slaPolicyId,
              workflowId: t.workflowId,
            }
          : {}),
      })),
    };
  }

  // ------------------------------------------------------------ catalogue

  async items(user: AuthenticatedUser, q: ListItemsDto) {
    const rows = await this.prisma.serviceCatalogItem.findMany({
      where: this.visibleItems(user.tenantId),
      select: ITEM_SELECT,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      take: 500,
    });
    const items = rows
      .map((r) => this.shapeItem(r, false))
      .filter((i) => i.types.length > 0)
      .filter(
        (i) =>
          matchesQuery(q.q, i.name, i.description, i.category) ||
          i.types.some((t) => matchesQuery(q.q, t.name, t.description)),
      );
    return { items };
  }

  async item(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.serviceCatalogItem.findFirst({
      where: { id, ...this.visibleItems(user.tenantId) },
      select: ITEM_SELECT,
    });
    if (!row) throw this.notFound();
    return this.shapeItem(row, false);
  }

  /** The form of one request type, as the requester will fill it in. */
  async type(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.serviceRequestType.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        isActive: true,
        catalogItem: { isVisible: true },
      },
      select: {
        ...TYPE_SELECT,
        catalogItem: { select: { id: true, name: true } },
      },
    });
    if (!row) throw this.notFound();
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      revision: row.revision,
      formFields: asFields(row.formFields),
      item: row.catalogItem,
    };
  }

  // ------------------------------------------------------------- requests

  async submit(user: AuthenticatedUser, dto: SubmitRequestDto) {
    const type = await this.prisma.serviceRequestType.findFirst({
      where: {
        id: dto.typeId,
        tenantId: user.tenantId,
        isActive: true,
        catalogItem: { isVisible: true },
      },
      select: TYPE_SELECT,
    });
    if (!type) throw this.notFound();
    const fields = asFields(type.formFields);
    const problems = answerProblems(fields, dto.answers);
    if (Object.keys(problems).length) {
      throw new BadRequestException({
        code: 'SERVICE_REQUEST_ANSWERS_INVALID',
        message: 'Some answers need attention.',
        fieldErrors: Object.entries(problems).map(([field, message]) => ({
          field,
          message,
        })),
      });
    }
    // Only the answers the form asked for are kept, in the form's own order.
    const answers: Record<string, Prisma.InputJsonValue> = {};
    for (const f of fields) {
      const v = dto.answers[f.key];
      if (v !== undefined && v !== null && v !== '') {
        answers[f.key] = v as Prisma.InputJsonValue;
      }
    }
    const pending: Parameters<ServiceCasesService['openForRequest']>[2] = [];
    const id = await this.prisma.$transaction(async (tx) => {
      const row = await tx.serviceRequest.create({
        data: {
          tenantId: user.tenantId,
          catalogItemId: type.catalogItemId,
          typeId: type.id,
          requesterUserId: user.userId,
          typeName: type.name,
          typeRevision: type.revision,
          formSnapshot: fields as unknown as Prisma.InputJsonValue,
          answers,
          slaPolicyId: type.slaPolicyId,
          workflowId: type.workflowId,
        },
        select: { id: true },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.SUBMITTED,
          entityType: 'ServiceRequest',
          entityId: row.id,
          beforeSnapshot: null,
          afterSnapshot: {
            typeId: type.id,
            typeRevision: type.revision,
            slaPolicyId: type.slaPolicyId,
            workflowId: type.workflowId,
          },
        },
        tx,
      );
      // WP-13.S5: the request and its case exist together or not at all.
      await this.cases.openForRequest(
        tx,
        {
          tenantId: user.tenantId,
          requestId: row.id,
          requesterUserId: user.userId,
          typeId: type.id,
          typeName: type.name,
          slaPolicyId: type.slaPolicyId,
          workflowId: type.workflowId,
        },
        pending,
      );
      return row.id;
    });
    for (const p of pending) {
      await this.notifications.emit({
        ...p.event,
        workflowEnqueued: p.enqueued,
      });
    }
    return this.mineGet(user, id);
  }

  private requestSelect = {
    id: true,
    typeId: true,
    typeName: true,
    typeRevision: true,
    status: true,
    submittedAt: true,
    cancelledAt: true,
    formSnapshot: true,
    answers: true,
    catalogItem: { select: { id: true, name: true } },
    serviceCase: { select: { id: true, caseNumber: true, status: true } },
  } satisfies Prisma.ServiceRequestSelect;

  async mine(user: AuthenticatedUser) {
    const rows = await this.prisma.serviceRequest.findMany({
      where: { tenantId: user.tenantId, requesterUserId: user.userId },
      select: {
        id: true,
        typeName: true,
        status: true,
        submittedAt: true,
        catalogItem: { select: { id: true, name: true } },
      },
      orderBy: { submittedAt: 'desc' },
      take: 200,
    });
    return { items: rows };
  }

  async mineGet(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.serviceRequest.findFirst({
      where: { id, tenantId: user.tenantId, requesterUserId: user.userId },
      select: this.requestSelect,
    });
    if (!row) throw this.notFound();
    return { ...row, formSnapshot: asFields(row.formSnapshot) };
  }

  async cancel(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.serviceRequest.findFirst({
      where: { id, tenantId: user.tenantId, requesterUserId: user.userId },
      select: { id: true },
    });
    if (!row) throw this.notFound();
    await this.prisma.$transaction(async (tx) => {
      const flipped = await tx.serviceRequest.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          requesterUserId: user.userId,
          status: 'SUBMITTED',
        },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      });
      if (flipped.count !== 1) {
        throw new ConflictException({
          code: 'SERVICE_REQUEST_STATE_CONFLICT',
          message: 'Only a submitted request can be cancelled.',
        });
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.CANCELLED,
          entityType: 'ServiceRequest',
          entityId: id,
          beforeSnapshot: { status: 'SUBMITTED' },
          afterSnapshot: { status: 'CANCELLED' },
        },
        tx,
      );
      await this.cases.cancelForRequest(tx, user.tenantId, id, user.userId);
    });
    return this.mineGet(user, id);
  }

  // --------------------------------------------------------------- manage

  async manageItems(user: AuthenticatedUser) {
    const rows = await this.prisma.serviceCatalogItem.findMany({
      where: { tenantId: user.tenantId },
      select: ITEM_SELECT,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      take: 500,
    });
    return { items: rows.map((r) => this.shapeItem(r, true)) };
  }

  async options(user: AuthenticatedUser) {
    const [slaPolicies, workflows] = await Promise.all([
      this.prisma.slaPolicy.findMany({
        where: { tenantId: user.tenantId },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
        take: 200,
      }),
      this.prisma.workflow.findMany({
        where: { tenantId: user.tenantId },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
        take: 200,
      }),
    ]);
    return { slaPolicies, workflows };
  }

  async manageRequests(user: AuthenticatedUser) {
    const rows = await this.prisma.serviceRequest.findMany({
      where: { tenantId: user.tenantId },
      select: {
        id: true,
        typeName: true,
        status: true,
        submittedAt: true,
        requesterUserId: true,
        catalogItem: { select: { id: true, name: true } },
      },
      orderBy: { submittedAt: 'desc' },
      take: 200,
    });
    const people = await this.prisma.user.findMany({
      where: {
        tenantId: user.tenantId,
        id: { in: [...new Set(rows.map((r) => r.requesterUserId))] },
      },
      select: { id: true, firstName: true, lastName: true },
    });
    const names = new Map(
      people.map((p) => [p.id, `${p.firstName} ${p.lastName}`.trim()]),
    );
    return {
      items: rows.map(({ requesterUserId, ...r }) => ({
        ...r,
        requesterName: names.get(requesterUserId) ?? null,
      })),
    };
  }

  async manageRequest(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.serviceRequest.findFirst({
      where: { id, tenantId: user.tenantId },
      select: { ...this.requestSelect, requesterUserId: true },
    });
    if (!row) throw this.notFound();
    const person = await this.prisma.user.findFirst({
      where: { id: row.requesterUserId, tenantId: user.tenantId },
      select: { firstName: true, lastName: true },
    });
    const { requesterUserId: _omit, ...rest } = row;
    void _omit;
    return {
      ...rest,
      formSnapshot: asFields(row.formSnapshot),
      requesterName: person
        ? `${person.firstName} ${person.lastName}`.trim()
        : null,
    };
  }

  private nameTaken() {
    return new ConflictException({
      code: 'SERVICE_CATALOG_NAME_TAKEN',
      message: 'That name is already used.',
    });
  }

  async createItem(user: AuthenticatedUser, dto: CreateItemDto) {
    const clash = await this.prisma.serviceCatalogItem.findFirst({
      where: {
        tenantId: user.tenantId,
        name: { equals: dto.name, mode: 'insensitive' },
      },
      select: { id: true },
    });
    if (clash) throw this.nameTaken();
    const id = await this.prisma.$transaction(async (tx) => {
      const row = await tx.serviceCatalogItem.create({
        data: {
          tenantId: user.tenantId,
          name: dto.name,
          description: dto.description ?? null,
          category: dto.category ?? null,
          sortOrder: dto.sortOrder ?? 0,
          isVisible: dto.isVisible ?? true,
          createdById: user.userId,
        },
        select: { id: true },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.ITEM_CREATED,
          entityType: 'ServiceCatalogItem',
          entityId: row.id,
          beforeSnapshot: null,
          afterSnapshot: { name: dto.name, isVisible: dto.isVisible ?? true },
        },
        tx,
      );
      return row.id;
    });
    return this.manageItem(user, id);
  }

  private async manageItem(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.serviceCatalogItem.findFirst({
      where: { id, tenantId: user.tenantId },
      select: ITEM_SELECT,
    });
    if (!row) throw this.notFound();
    return this.shapeItem(row, true);
  }

  async updateItem(user: AuthenticatedUser, id: string, dto: UpdateItemDto) {
    const existing = await this.prisma.serviceCatalogItem.findFirst({
      where: { id, tenantId: user.tenantId },
      select: {
        id: true,
        name: true,
        isVisible: true,
        category: true,
        sortOrder: true,
      },
    });
    if (!existing) throw this.notFound();
    if (dto.name && dto.name.toLowerCase() !== existing.name.toLowerCase()) {
      const clash = await this.prisma.serviceCatalogItem.findFirst({
        where: {
          tenantId: user.tenantId,
          id: { not: id },
          name: { equals: dto.name, mode: 'insensitive' },
        },
        select: { id: true },
      });
      if (clash) throw this.nameTaken();
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.serviceCatalogItem.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description }
            : {}),
          ...(dto.category !== undefined ? { category: dto.category } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
          ...(dto.isVisible !== undefined ? { isVisible: dto.isVisible } : {}),
          updatedById: user.userId,
        },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.ITEM_UPDATED,
          entityType: 'ServiceCatalogItem',
          entityId: id,
          beforeSnapshot: {
            name: existing.name,
            isVisible: existing.isVisible,
          },
          afterSnapshot: {
            name: dto.name ?? existing.name,
            isVisible: dto.isVisible ?? existing.isVisible,
          },
        },
        tx,
      );
    });
    return this.manageItem(user, id);
  }

  private async checkLinks(
    tenantId: string,
    slaPolicyId: string | null | undefined,
    workflowId: string | null | undefined,
  ) {
    const [sla, workflow] = await Promise.all([
      slaPolicyId
        ? this.prisma.slaPolicy.count({ where: { id: slaPolicyId, tenantId } })
        : Promise.resolve(1),
      workflowId
        ? this.prisma.workflow.count({ where: { id: workflowId, tenantId } })
        : Promise.resolve(1),
    ]);
    if (!sla || !workflow) {
      throw new BadRequestException({
        code: 'SERVICE_CATALOG_LINK_INVALID',
        message:
          'The SLA policy or workflow does not exist for this organisation.',
      });
    }
  }

  private checkForm(fields: FormFieldDto[]) {
    const problem = formDefinitionProblem(fields);
    if (problem) {
      throw new BadRequestException({
        code: 'SERVICE_CATALOG_FORM_INVALID',
        message: problem,
      });
    }
  }

  async createType(
    user: AuthenticatedUser,
    itemId: string,
    dto: CreateTypeDto,
  ) {
    const item = await this.prisma.serviceCatalogItem.findFirst({
      where: { id: itemId, tenantId: user.tenantId },
      select: { id: true },
    });
    if (!item) throw this.notFound();
    this.checkForm(dto.formFields);
    await this.checkLinks(user.tenantId, dto.slaPolicyId, dto.workflowId);
    const clash = await this.prisma.serviceRequestType.findFirst({
      where: {
        tenantId: user.tenantId,
        catalogItemId: itemId,
        name: { equals: dto.name, mode: 'insensitive' },
      },
      select: { id: true },
    });
    if (clash) throw this.nameTaken();
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.serviceRequestType.create({
        data: {
          tenantId: user.tenantId,
          catalogItemId: itemId,
          name: dto.name,
          description: dto.description ?? null,
          formFields: cleanFields(
            dto.formFields,
          ) as unknown as Prisma.InputJsonValue,
          slaPolicyId: dto.slaPolicyId ?? null,
          workflowId: dto.workflowId ?? null,
          createdById: user.userId,
        },
        select: { id: true },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.TYPE_CREATED,
          entityType: 'ServiceRequestType',
          entityId: row.id,
          beforeSnapshot: null,
          afterSnapshot: {
            name: dto.name,
            fields: dto.formFields.length,
            slaPolicyId: dto.slaPolicyId ?? null,
            workflowId: dto.workflowId ?? null,
          },
        },
        tx,
      );
    });
    return this.manageItem(user, itemId);
  }

  async updateType(user: AuthenticatedUser, id: string, dto: UpdateTypeDto) {
    const existing = await this.prisma.serviceRequestType.findFirst({
      where: { id, tenantId: user.tenantId },
      select: { ...TYPE_SELECT },
    });
    if (!existing) throw this.notFound();
    if (dto.formFields) this.checkForm(dto.formFields);
    await this.checkLinks(user.tenantId, dto.slaPolicyId, dto.workflowId);
    if (dto.name && dto.name.toLowerCase() !== existing.name.toLowerCase()) {
      const clash = await this.prisma.serviceRequestType.findFirst({
        where: {
          tenantId: user.tenantId,
          catalogItemId: existing.catalogItemId,
          id: { not: id },
          name: { equals: dto.name, mode: 'insensitive' },
        },
        select: { id: true },
      });
      if (clash) throw this.nameTaken();
    }
    const formChanged = dto.formFields !== undefined;
    await this.prisma.$transaction(async (tx) => {
      await tx.serviceRequestType.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description }
            : {}),
          ...(formChanged
            ? {
                formFields: cleanFields(
                  dto.formFields as FormFieldDto[],
                ) as unknown as Prisma.InputJsonValue,
                revision: { increment: 1 },
              }
            : {}),
          ...(dto.slaPolicyId !== undefined
            ? { slaPolicyId: dto.slaPolicyId }
            : {}),
          ...(dto.workflowId !== undefined
            ? { workflowId: dto.workflowId }
            : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          updatedById: user.userId,
        },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.TYPE_UPDATED,
          entityType: 'ServiceRequestType',
          entityId: id,
          beforeSnapshot: {
            name: existing.name,
            revision: existing.revision,
            isActive: existing.isActive,
            slaPolicyId: existing.slaPolicyId,
            workflowId: existing.workflowId,
          },
          afterSnapshot: {
            name: dto.name ?? existing.name,
            revision: existing.revision + (formChanged ? 1 : 0),
            isActive: dto.isActive ?? existing.isActive,
            slaPolicyId:
              dto.slaPolicyId === undefined
                ? existing.slaPolicyId
                : dto.slaPolicyId,
            workflowId:
              dto.workflowId === undefined
                ? existing.workflowId
                : dto.workflowId,
          },
        },
        tx,
      );
    });
    return this.manageItem(user, existing.catalogItemId);
  }
}
