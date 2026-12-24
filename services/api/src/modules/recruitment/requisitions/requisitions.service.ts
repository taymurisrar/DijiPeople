import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, SecurityPrivilege } from '@prisma/client';
import { employeeScopeWhere } from '../../../common/security/employee-scope';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import {
  budgetVerdict,
  decisionVerdict,
  isRequisitionEditable,
} from './requisition-rules';
import type {
  CreateRequisitionDto,
  DecideRequisitionDto,
  ListBudgetsDto,
  ListRequisitionsDto,
  SubmitRequisitionDto,
  UpdateRequisitionDto,
  UpsertBudgetDto,
} from './requisition.dto';

/*
 * DP-MASTER WP-07.S1. Hiring requisitions with a headcount budget and a human decision.
 *
 * A requisition is drafted by a hiring manager (or someone raising it for them) and submitted; the
 * hiring manager's own manager decides it, HR (requisitions:MANAGE) may override, and nobody decides
 * a request they raised or are the hiring manager of. Approving counts the headcount against the
 * department's budget for the period of the needed-by date and refuses to go past it unless HR
 * explicitly approves the exception. An approved requisition yields exactly one job opening:
 * JobOpening.requisitionId is unique, so a double click or a retry cannot make a second.
 */
const AUDIT = {
  CREATED: 'HIRING_REQUISITION_CREATED',
  UPDATED: 'HIRING_REQUISITION_UPDATED',
  SUBMITTED: 'HIRING_REQUISITION_SUBMITTED',
  APPROVED: 'HIRING_REQUISITION_APPROVED',
  REJECTED: 'HIRING_REQUISITION_REJECTED',
  CANCELLED: 'HIRING_REQUISITION_CANCELLED',
  OPENING: 'HIRING_REQUISITION_OPENING_CREATED',
  BUDGET: 'HEADCOUNT_BUDGET_SET',
} as const;

export const REQUISITION_MANAGE_KEY = 'recruitment.requisition.manage';
const canManage = (user: AuthenticatedUser) =>
  user.permissionKeys.includes(REQUISITION_MANAGE_KEY);

const dayColumn = (label: string) => new Date(`${label}T00:00:00.000Z`);
const dayLabel = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
function isRealDay(label: string) {
  const d = dayColumn(label);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === label;
}
const fullName = (e: { firstName: string; lastName: string }) =>
  `${e.firstName} ${e.lastName}`.trim();

const PERSON = {
  firstName: true,
  lastName: true,
  userId: true,
  managerEmployeeId: true,
} satisfies Prisma.EmployeeSelect;

const SELECT = {
  id: true,
  positionTitle: true,
  headcount: true,
  departmentId: true,
  businessUnitId: true,
  site: true,
  neededBy: true,
  budgetBandMin: true,
  budgetBandMax: true,
  currencyCode: true,
  justification: true,
  hiringManagerEmployeeId: true,
  requestedById: true,
  status: true,
  approvalVersion: true,
  submittedAt: true,
  decidedById: true,
  decidedAt: true,
  decisionNote: true,
  budgetId: true,
  exceptionRequested: true,
  exceptionNote: true,
  exceptionApproved: true,
  createdAt: true,
  department: { select: { name: true } },
  hiringManager: { select: PERSON },
  jobOpening: { select: { id: true, title: true } },
  events: {
    orderBy: [{ version: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      version: true,
      action: true,
      actorUserId: true,
      note: true,
      createdAt: true,
    },
  },
} satisfies Prisma.HiringRequisitionSelect;
type Row = Prisma.HiringRequisitionGetPayload<{ select: typeof SELECT }>;

@Injectable()
export class RequisitionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async me(user: AuthenticatedUser) {
    const own = await this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, userId: user.userId, isDeleted: false },
      select: { id: true },
    });
    return own?.id ?? null;
  }

  /** Requisitions you raised, are the hiring manager of, or whose hiring manager is in your reach. */
  private async reach(
    user: AuthenticatedUser,
  ): Promise<Prisma.HiringRequisitionWhereInput> {
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    if (scope && Object.keys(scope).length === 0) {
      return { tenantId: user.tenantId };
    }
    const meId = await this.me(user);
    const or: Prisma.HiringRequisitionWhereInput[] = [
      { requestedById: user.userId },
      ...(meId ? [{ hiringManagerEmployeeId: meId }] : []),
      ...(scope
        ? [{ hiringManager: { tenantId: user.tenantId, ...scope } }]
        : []),
    ];
    return { tenantId: user.tenantId, OR: or };
  }

  private present(user: AuthenticatedUser, r: Row, meId: string | null) {
    const mine = r.requestedById === user.userId;
    const verdict = decisionVerdict(
      { userId: user.userId, employeeId: meId, canManage: canManage(user) },
      {
        requestedById: r.requestedById,
        hiringManagerEmployeeId: r.hiringManagerEmployeeId,
        approverEmployeeId: r.hiringManager.managerEmployeeId,
      },
    );
    return {
      id: r.id,
      positionTitle: r.positionTitle,
      headcount: r.headcount,
      departmentId: r.departmentId,
      departmentName: r.department.name,
      businessUnitId: r.businessUnitId,
      site: r.site,
      neededBy: dayLabel(r.neededBy),
      budgetBandMin: r.budgetBandMin?.toString() ?? null,
      budgetBandMax: r.budgetBandMax?.toString() ?? null,
      currencyCode: r.currencyCode,
      justification: r.justification,
      hiringManagerEmployeeId: r.hiringManagerEmployeeId,
      hiringManagerName: fullName(r.hiringManager),
      status: r.status,
      approvalVersion: r.approvalVersion,
      submittedAt: r.submittedAt,
      decidedAt: r.decidedAt,
      decisionNote: r.decisionNote,
      exceptionRequested: r.exceptionRequested,
      exceptionNote: r.exceptionNote,
      exceptionApproved: r.exceptionApproved,
      opening: r.jobOpening,
      mine,
      canEdit: mine && isRequisitionEditable(r.status),
      canCancel: mine && ['DRAFT', 'SUBMITTED', 'REJECTED'].includes(r.status),
      canDecide: r.status === 'SUBMITTED' && verdict.ok,
      canCreateOpening: r.status === 'APPROVED' && !r.jobOpening,
      history: r.events,
    };
  }

  async list(user: AuthenticatedUser, q: ListRequisitionsDto) {
    const meId = await this.me(user);
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const reach = await this.reach(user);
    const where: Prisma.HiringRequisitionWhereInput = {
      AND: [
        reach,
        {
          tenantId: user.tenantId,
          ...(q.status ? { status: q.status } : {}),
          ...(q.departmentId ? { departmentId: q.departmentId } : {}),
          ...(q.awaitingMe
            ? {
                status: 'SUBMITTED' as const,
                requestedById: { not: user.userId },
                ...(canManage(user)
                  ? {}
                  : {
                      hiringManager: {
                        tenantId: user.tenantId,
                        managerEmployeeId: meId ?? '__none__',
                      },
                    }),
                ...(meId ? { hiringManagerEmployeeId: { not: meId } } : {}),
              }
            : {}),
        },
      ],
    };
    const [rows, total] = await Promise.all([
      this.prisma.hiringRequisition.findMany({
        where,
        select: SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.hiringRequisition.count({ where }),
    ]);
    return {
      items: rows.map((r) => this.present(user, r, meId)),
      total,
      page,
      pageSize,
    };
  }

  private async visible(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.hiringRequisition.findFirst({
      where: { AND: [await this.reach(user), { id, tenantId: user.tenantId }] },
      select: SELECT,
    });
    if (!row) throw new NotFoundException('Requisition not found.');
    return row;
  }

  async get(user: AuthenticatedUser, id: string) {
    return this.present(
      user,
      await this.visible(user, id),
      await this.me(user),
    );
  }

  private async checkFields(
    user: AuthenticatedUser,
    dto: CreateRequisitionDto,
  ) {
    if (!isRealDay(dto.neededBy)) {
      throw new BadRequestException({
        code: 'REQUISITION_INVALID_DATE',
        message: 'That is not a real date.',
        fieldErrors: { neededBy: ['Invalid date.'] },
      });
    }
    if (
      dto.budgetBandMin !== undefined &&
      dto.budgetBandMax !== undefined &&
      dto.budgetBandMin > dto.budgetBandMax
    ) {
      throw new BadRequestException({
        code: 'REQUISITION_BAND_ORDER',
        message: 'The budget band minimum cannot be above the maximum.',
        fieldErrors: { budgetBandMin: ['Above the maximum.'] },
      });
    }
    const [department, unit] = await Promise.all([
      this.prisma.department.findFirst({
        where: { id: dto.departmentId, tenantId: user.tenantId },
        select: { id: true },
      }),
      dto.businessUnitId
        ? this.prisma.businessUnit.findFirst({
            where: { id: dto.businessUnitId, tenantId: user.tenantId },
            select: { id: true },
          })
        : Promise.resolve({ id: '' }),
    ]);
    if (!department || !unit) {
      throw new BadRequestException({
        code: 'REQUISITION_LINK_NOT_FOUND',
        message: 'The department or business unit does not exist.',
      });
    }
    const hiringManagerId =
      dto.hiringManagerEmployeeId ?? (await this.me(user));
    if (!hiringManagerId) {
      throw new BadRequestException({
        code: 'REQUISITION_LINK_NOT_FOUND',
        message: 'Choose the hiring manager.',
        fieldErrors: { hiringManagerEmployeeId: ['Required.'] },
      });
    }
    const manager = await this.prisma.employee.findFirst({
      where: { id: hiringManagerId, tenantId: user.tenantId, isDeleted: false },
      select: { id: true },
    });
    if (!manager) {
      throw new BadRequestException({
        code: 'REQUISITION_LINK_NOT_FOUND',
        message: 'The hiring manager does not exist.',
      });
    }
    return hiringManagerId;
  }

  private columns(dto: CreateRequisitionDto, hiringManagerEmployeeId: string) {
    return {
      positionTitle: dto.positionTitle,
      headcount: dto.headcount,
      departmentId: dto.departmentId,
      businessUnitId: dto.businessUnitId ?? null,
      site: dto.site ?? null,
      neededBy: dayColumn(dto.neededBy),
      budgetBandMin: dto.budgetBandMin ?? null,
      budgetBandMax: dto.budgetBandMax ?? null,
      currencyCode: dto.currencyCode ?? null,
      justification: dto.justification,
      hiringManagerEmployeeId,
    };
  }

  async create(user: AuthenticatedUser, dto: CreateRequisitionDto) {
    const hiringManagerEmployeeId = await this.checkFields(user, dto);
    const id = await this.prisma.$transaction(async (tx) => {
      const row = await tx.hiringRequisition.create({
        data: {
          tenantId: user.tenantId,
          requestedById: user.userId,
          ...this.columns(dto, hiringManagerEmployeeId),
        },
        select: { id: true },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.CREATED,
          entityType: 'HiringRequisition',
          entityId: row.id,
          beforeSnapshot: null,
          afterSnapshot: {
            positionTitle: dto.positionTitle,
            headcount: dto.headcount,
            departmentId: dto.departmentId,
          },
        },
        tx,
      );
      return row.id;
    });
    return this.get(user, id);
  }

  private async mutable(user: AuthenticatedUser, id: string) {
    const row = await this.visible(user, id);
    if (row.requestedById !== user.userId) {
      throw new ForbiddenException({
        code: 'REQUISITION_NOT_REQUESTER',
        message: 'Only the person who raised this requisition can change it.',
      });
    }
    return row;
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateRequisitionDto) {
    const before = await this.mutable(user, id);
    if (!isRequisitionEditable(before.status)) {
      throw new ConflictException({
        code: 'REQUISITION_NOT_EDITABLE',
        message: 'Only a draft or a rejected requisition can be edited.',
      });
    }
    const hiringManagerEmployeeId = await this.checkFields(user, dto);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.hiringRequisition.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          status: { in: ['DRAFT', 'REJECTED'] },
        },
        data: {
          ...this.columns(dto, hiringManagerEmployeeId),
          // A rejected requisition returns to draft once the requester reworks it.
          status: 'DRAFT',
        },
      });
      if (count !== 1) {
        throw new ConflictException({
          code: 'REQUISITION_NOT_EDITABLE',
          message: 'Only a draft or a rejected requisition can be edited.',
        });
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.UPDATED,
          entityType: 'HiringRequisition',
          entityId: id,
          beforeSnapshot: {
            positionTitle: before.positionTitle,
            headcount: before.headcount,
          },
          afterSnapshot: {
            positionTitle: dto.positionTitle,
            headcount: dto.headcount,
          },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  async submit(user: AuthenticatedUser, id: string, dto: SubmitRequisitionDto) {
    await this.mutable(user, id);
    if (dto.exceptionRequested && !dto.exceptionNote?.trim()) {
      throw new BadRequestException({
        code: 'REQUISITION_EXCEPTION_NOTE',
        message: 'Say why the headcount is needed past the budget.',
        fieldErrors: { exceptionNote: ['Required.'] },
      });
    }
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.hiringRequisition.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          status: { in: ['DRAFT', 'REJECTED'] },
        },
        data: {
          status: 'SUBMITTED',
          approvalVersion: { increment: 1 },
          submittedAt: new Date(),
          decidedAt: null,
          decidedById: null,
          decisionNote: null,
          exceptionRequested: dto.exceptionRequested === true,
          exceptionNote: dto.exceptionRequested
            ? (dto.exceptionNote?.trim() ?? null)
            : null,
          exceptionApproved: false,
        },
      });
      if (count !== 1) {
        throw new ConflictException({
          code: 'REQUISITION_BAD_STATE',
          message: 'This requisition cannot be submitted in its current state.',
        });
      }
      const after = await tx.hiringRequisition.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: { approvalVersion: true },
      });
      await tx.hiringRequisitionEvent.create({
        data: {
          tenantId: user.tenantId,
          requisitionId: id,
          version: after.approvalVersion,
          action: 'SUBMITTED',
          actorUserId: user.userId,
          note: dto.exceptionRequested ? (dto.exceptionNote ?? null) : null,
        },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.SUBMITTED,
          entityType: 'HiringRequisition',
          entityId: id,
          beforeSnapshot: null,
          afterSnapshot: {
            version: after.approvalVersion,
            exceptionRequested: dto.exceptionRequested === true,
          },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  async cancel(user: AuthenticatedUser, id: string) {
    await this.mutable(user, id);
    await this.prisma.$transaction(async (tx) => {
      const current = await tx.hiringRequisition.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: { approvalVersion: true },
      });
      const { count } = await tx.hiringRequisition.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          status: { in: ['DRAFT', 'SUBMITTED', 'REJECTED'] },
        },
        data: { status: 'CANCELLED' },
      });
      if (count !== 1) {
        throw new ConflictException({
          code: 'REQUISITION_BAD_STATE',
          message: 'An approved requisition cannot be cancelled here.',
        });
      }
      await tx.hiringRequisitionEvent.create({
        data: {
          tenantId: user.tenantId,
          requisitionId: id,
          version: current.approvalVersion,
          action: 'CANCELLED',
          actorUserId: user.userId,
        },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.CANCELLED,
          entityType: 'HiringRequisition',
          entityId: id,
          beforeSnapshot: null,
          afterSnapshot: null,
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  /** The budget whose period holds the day, or null. */
  private async budgetFor(
    tx: Prisma.TransactionClient,
    tenantId: string,
    departmentId: string,
    day: Date,
  ) {
    return tx.headcountBudget.findFirst({
      where: {
        tenantId,
        departmentId,
        periodStart: { lte: day },
        periodEnd: { gte: day },
      },
      select: { id: true, approvedHeadcount: true },
    });
  }

  async decide(user: AuthenticatedUser, id: string, dto: DecideRequisitionDto) {
    const row = await this.visible(user, id);
    const verdict = decisionVerdict(
      {
        userId: user.userId,
        employeeId: await this.me(user),
        canManage: canManage(user),
      },
      {
        requestedById: row.requestedById,
        hiringManagerEmployeeId: row.hiringManagerEmployeeId,
        approverEmployeeId: row.hiringManager.managerEmployeeId,
      },
    );
    if (!verdict.ok) {
      throw new ForbiddenException(
        verdict.reason === 'SELF'
          ? {
              code: 'REQUISITION_SELF_DECISION',
              message: 'You cannot decide a requisition you raised or manage.',
            }
          : {
              code: 'REQUISITION_NOT_APPROVER',
              message:
                "Only the hiring manager's manager or HR can decide this.",
            },
      );
    }
    if (dto.decision === 'REJECT' && !dto.note?.trim()) {
      throw new BadRequestException({
        code: 'REQUISITION_REJECT_NOTE',
        message: 'Say why the requisition is rejected.',
        fieldErrors: { note: ['Required.'] },
      });
    }
    if (dto.approveException && !canManage(user)) {
      throw new ForbiddenException({
        code: 'REQUISITION_EXCEPTION_FORBIDDEN',
        message: 'Only HR can approve a headcount past the budget.',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      if (dto.decision === 'REJECT') {
        await this.settle(tx, user, row, {
          status: 'REJECTED',
          action: 'REJECTED',
          audit: AUDIT.REJECTED,
          note: dto.note?.trim() ?? null,
          budgetId: null,
          exceptionApproved: false,
        });
        return;
      }
      const budget = await this.budgetFor(
        tx,
        user.tenantId,
        row.departmentId,
        row.neededBy,
      );
      let used = 0;
      if (budget) {
        // Two approvals racing for the last seats must not both pass: serialise them on the budget row.
        await tx.$queryRaw`SELECT "id" FROM "HeadcountBudget" WHERE "id" = ${budget.id} AND "tenantId" = ${user.tenantId} FOR UPDATE`;
        const sum = await tx.hiringRequisition.aggregate({
          where: {
            tenantId: user.tenantId,
            budgetId: budget.id,
            status: 'APPROVED',
            id: { not: row.id },
          },
          _sum: { headcount: true },
        });
        used = sum._sum.headcount ?? 0;
      }
      const fit = budgetVerdict(
        budget?.approvedHeadcount ?? null,
        used,
        row.headcount,
      );
      if (!fit.fits && !dto.approveException) {
        throw new ConflictException({
          code: 'REQUISITION_BUDGET_EXCEEDED',
          message: `Approving ${row.headcount} would go ${fit.over} past the headcount budget.`,
        });
      }
      if (!fit.fits && !dto.note?.trim()) {
        throw new BadRequestException({
          code: 'REQUISITION_EXCEPTION_NOTE',
          message: 'Say why the headcount is approved past the budget.',
          fieldErrors: { note: ['Required.'] },
        });
      }
      await this.settle(tx, user, row, {
        status: 'APPROVED',
        action: fit.fits ? 'APPROVED' : 'APPROVED_WITH_EXCEPTION',
        audit: AUDIT.APPROVED,
        note: dto.note?.trim() ?? null,
        budgetId: budget?.id ?? null,
        exceptionApproved: !fit.fits,
      });
    });
    return this.get(user, id);
  }

  private async settle(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    row: Row,
    outcome: {
      status: 'APPROVED' | 'REJECTED';
      action: 'APPROVED' | 'APPROVED_WITH_EXCEPTION' | 'REJECTED';
      audit: string;
      note: string | null;
      budgetId: string | null;
      exceptionApproved: boolean;
    },
  ) {
    // The version is part of the guard: a decision made on version 1 cannot land on a resubmission.
    const { count } = await tx.hiringRequisition.updateMany({
      where: {
        id: row.id,
        tenantId: user.tenantId,
        status: 'SUBMITTED',
        approvalVersion: row.approvalVersion,
      },
      data: {
        status: outcome.status,
        decidedById: user.userId,
        decidedAt: new Date(),
        decisionNote: outcome.note,
        budgetId: outcome.budgetId,
        exceptionApproved: outcome.exceptionApproved,
      },
    });
    if (count !== 1) {
      throw new ConflictException({
        code: 'REQUISITION_BAD_STATE',
        message: 'This requisition is not waiting for a decision.',
      });
    }
    await tx.hiringRequisitionEvent.create({
      data: {
        tenantId: user.tenantId,
        requisitionId: row.id,
        version: row.approvalVersion,
        action: outcome.action,
        actorUserId: user.userId,
        note: outcome.note,
      },
    });
    await this.audit.log(
      {
        tenantId: user.tenantId,
        actorUserId: user.userId,
        action: outcome.audit,
        entityType: 'HiringRequisition',
        entityId: row.id,
        beforeSnapshot: { status: row.status },
        afterSnapshot: {
          status: outcome.status,
          version: row.approvalVersion,
          exception: outcome.exceptionApproved,
        },
      },
      tx,
    );
  }

  /** One opening per approved requisition. The unique link makes a retry or a double click a conflict. */
  async createOpening(user: AuthenticatedUser, id: string) {
    const row = await this.visible(user, id);
    if (row.status !== 'APPROVED') {
      throw new ConflictException({
        code: 'REQUISITION_NOT_APPROVED',
        message: 'Only an approved requisition can open a position.',
      });
    }
    try {
      await this.prisma.$transaction(async (tx) => {
        const code = `REQ-${row.id.slice(0, 8).toUpperCase()}`;
        const titleTaken = await tx.jobOpening.findFirst({
          where: { tenantId: user.tenantId, title: row.positionTitle },
          select: { id: true },
        });
        const opening = await tx.jobOpening.create({
          data: {
            tenantId: user.tenantId,
            requisitionId: row.id,
            title: titleTaken
              ? `${row.positionTitle} (${code})`
              : row.positionTitle,
            code,
            description: row.justification,
            status: 'DRAFT',
            createdById: user.userId,
            updatedById: user.userId,
          },
          select: { id: true },
        });
        await tx.hiringRequisitionEvent.create({
          data: {
            tenantId: user.tenantId,
            requisitionId: row.id,
            version: row.approvalVersion,
            action: 'OPENING_CREATED',
            actorUserId: user.userId,
          },
        });
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.OPENING,
            entityType: 'HiringRequisition',
            entityId: row.id,
            beforeSnapshot: null,
            afterSnapshot: { jobOpeningId: opening.id },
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
          code: 'REQUISITION_OPENING_EXISTS',
          message: 'This requisition already has its opening.',
        });
      }
      throw error;
    }
    return this.get(user, id);
  }

  /** What a requisition form can choose from: this tenant's active departments. */
  async options(user: AuthenticatedUser) {
    const departments = await this.prisma.department.findMany({
      where: { tenantId: user.tenantId, isActive: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true },
      take: 500,
    });
    return { departments };
  }

  // ---- budgets -------------------------------------------------------------------------

  async listBudgets(user: AuthenticatedUser, q: ListBudgetsDto) {
    const rows = await this.prisma.headcountBudget.findMany({
      where: {
        tenantId: user.tenantId,
        ...(q.departmentId ? { departmentId: q.departmentId } : {}),
      },
      orderBy: [{ periodStart: 'desc' }, { id: 'asc' }],
      select: {
        id: true,
        departmentId: true,
        periodStart: true,
        periodEnd: true,
        approvedHeadcount: true,
        department: { select: { name: true } },
      },
      take: 200,
    });
    const used = await this.prisma.hiringRequisition.groupBy({
      by: ['budgetId'],
      where: {
        tenantId: user.tenantId,
        status: 'APPROVED',
        budgetId: { in: rows.map((r) => r.id) },
      },
      _sum: { headcount: true },
    });
    const usedBy = new Map(
      used.map((u) => [u.budgetId, u._sum.headcount ?? 0]),
    );
    return rows.map((r) => ({
      id: r.id,
      departmentId: r.departmentId,
      departmentName: r.department.name,
      periodStart: dayLabel(r.periodStart),
      periodEnd: dayLabel(r.periodEnd),
      approvedHeadcount: r.approvedHeadcount,
      usedHeadcount: usedBy.get(r.id) ?? 0,
    }));
  }

  async upsertBudget(user: AuthenticatedUser, dto: UpsertBudgetDto) {
    if (
      !isRealDay(dto.periodStart) ||
      !isRealDay(dto.periodEnd) ||
      dto.periodEnd < dto.periodStart
    ) {
      throw new BadRequestException({
        code: 'REQUISITION_INVALID_DATE',
        message: 'The period must be real days, ending on or after its start.',
        fieldErrors: { periodEnd: ['Invalid period.'] },
      });
    }
    const department = await this.prisma.department.findFirst({
      where: { id: dto.departmentId, tenantId: user.tenantId },
      select: { id: true },
    });
    if (!department) {
      throw new BadRequestException({
        code: 'REQUISITION_LINK_NOT_FOUND',
        message: 'The department does not exist.',
      });
    }
    const start = dayColumn(dto.periodStart);
    const end = dayColumn(dto.periodEnd);
    await this.prisma.$transaction(async (tx) => {
      // A budget period must not overlap another for the department: a requisition's day would match two.
      const overlap = await tx.headcountBudget.findFirst({
        where: {
          tenantId: user.tenantId,
          departmentId: dto.departmentId,
          NOT: { periodStart: start },
          periodStart: { lte: end },
          periodEnd: { gte: start },
        },
        select: { id: true },
      });
      if (overlap) {
        throw new ConflictException({
          code: 'HEADCOUNT_BUDGET_OVERLAP',
          message: 'That period overlaps another budget for the department.',
        });
      }
      const budget = await tx.headcountBudget.upsert({
        where: {
          tenantId_departmentId_periodStart: {
            tenantId: user.tenantId,
            departmentId: dto.departmentId,
            periodStart: start,
          },
        },
        create: {
          tenantId: user.tenantId,
          departmentId: dto.departmentId,
          periodStart: start,
          periodEnd: end,
          approvedHeadcount: dto.approvedHeadcount,
          createdById: user.userId,
        },
        update: { periodEnd: end, approvedHeadcount: dto.approvedHeadcount },
        select: { id: true },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.BUDGET,
          entityType: 'HeadcountBudget',
          entityId: budget.id,
          beforeSnapshot: null,
          afterSnapshot: {
            departmentId: dto.departmentId,
            periodStart: dto.periodStart,
            periodEnd: dto.periodEnd,
            approvedHeadcount: dto.approvedHeadcount,
          },
        },
        tx,
      );
    });
    return this.listBudgets(user, { departmentId: dto.departmentId });
  }
}
