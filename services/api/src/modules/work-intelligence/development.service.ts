import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, SecurityPrivilege } from '@prisma/client';
import { employeeScopeWhere } from '../../common/security/employee-scope';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type {
  ApplyDto,
  CreateOpportunityDto,
  CreatePlanDto,
  ListApplicationsDto,
  ListOpportunitiesDto,
  ListPlansDto,
  PlanItemDto,
  ReviewDto,
  UpdatePlanDto,
} from './dto/development.dto';
import { isPlanEditable, reviewVerdict } from './development-rules';
import { fromDateColumn, isRealDay, toDateColumn } from './training-dates';
import { zoneDayKey } from './work-zone';
import { WorkZoneService } from './work-zone.service';

/*
 * DP-MASTER WP-12.S8. Development plans and internal opportunities, with a human decision.
 * A plan is the employee's own; their manager (or HR, who may override) approves it or sends it
 * back with a reason, and nobody decides their own. Opportunities are published by HR; anyone may
 * put themselves forward and the applicant's manager (or HR) decides. Nothing is automatic.
 */
const AUDIT = {
  PLAN_CREATED: 'DEVELOPMENT_PLAN_CREATED',
  PLAN_UPDATED: 'DEVELOPMENT_PLAN_UPDATED',
  PLAN_SUBMITTED: 'DEVELOPMENT_PLAN_SUBMITTED',
  PLAN_REVIEWED: 'DEVELOPMENT_PLAN_REVIEWED',
  PLAN_ARCHIVED: 'DEVELOPMENT_PLAN_ARCHIVED',
  OPPORTUNITY_CREATED: 'INTERNAL_OPPORTUNITY_CREATED',
  OPPORTUNITY_STATE: 'INTERNAL_OPPORTUNITY_STATE_CHANGED',
  APPLIED: 'OPPORTUNITY_APPLIED',
  WITHDRAWN: 'OPPORTUNITY_APPLICATION_WITHDRAWN',
  APPLICATION_REVIEWED: 'OPPORTUNITY_APPLICATION_REVIEWED',
} as const;

export const DEVELOPMENT_MANAGE_KEY = 'development.manage';
const canManage = (user: AuthenticatedUser) =>
  user.permissionKeys.includes(DEVELOPMENT_MANAGE_KEY);

const PERSON_SELECT = {
  firstName: true,
  lastName: true,
  userId: true,
  managerEmployeeId: true,
} satisfies Prisma.EmployeeSelect;

const PLAN_SELECT = {
  id: true,
  employeeId: true,
  title: true,
  goal: true,
  status: true,
  submittedAt: true,
  reviewedAt: true,
  reviewNote: true,
  employee: { select: PERSON_SELECT },
  items: {
    orderBy: { position: 'asc' },
    select: {
      id: true,
      title: true,
      courseId: true,
      certificationTypeId: true,
      targetDate: true,
      course: {
        select: { key: true, publishedVersion: { select: { title: true } } },
      },
      certificationType: { select: { name: true } },
    },
  },
} satisfies Prisma.DevelopmentPlanSelect;
type PlanRow = Prisma.DevelopmentPlanGetPayload<{
  select: typeof PLAN_SELECT;
}>;

const APPLICATION_SELECT = {
  id: true,
  opportunityId: true,
  employeeId: true,
  status: true,
  note: true,
  reviewedAt: true,
  reviewNote: true,
  opportunity: { select: { title: true } },
  employee: { select: PERSON_SELECT },
} satisfies Prisma.OpportunityApplicationSelect;
type ApplicationRow = Prisma.OpportunityApplicationGetPayload<{
  select: typeof APPLICATION_SELECT;
}>;

const OPPORTUNITY_SELECT = {
  id: true,
  title: true,
  description: true,
  queueId: true,
  closesOn: true,
  status: true,
  queue: { select: { name: true } },
  _count: { select: { applications: true } },
} satisfies Prisma.InternalOpportunitySelect;
type OpportunityRow = Prisma.InternalOpportunityGetPayload<{
  select: typeof OPPORTUNITY_SELECT;
}>;

const fullName = (e: { firstName: string; lastName: string }) =>
  `${e.firstName} ${e.lastName}`.trim();

@Injectable()
export class DevelopmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly zones: WorkZoneService,
  ) {}

  private async today(tenantId: string) {
    return zoneDayKey(Date.now(), await this.zones.tenantZone(tenantId));
  }

  private async me(user: AuthenticatedUser) {
    const own = await this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, userId: user.userId, isDeleted: false },
      select: { id: true },
    });
    return own?.id ?? null;
  }

  private async ownEmployee(user: AuthenticatedUser) {
    const id = await this.me(user);
    if (!id) throw new NotFoundException('Employee not found.');
    return id;
  }

  /** Someone you may see: yourself, your direct reports, or anyone inside your read reach. */
  private async reach(
    user: AuthenticatedUser,
  ): Promise<Prisma.EmployeeWhereInput> {
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    const meId = await this.me(user);
    // Tenant-wide reach comes back as an empty filter, which must never sit inside an OR.
    if (scope && Object.keys(scope).length === 0) {
      return { tenantId: user.tenantId, isDeleted: false };
    }
    const or: Prisma.EmployeeWhereInput[] = [
      { userId: user.userId },
      ...(meId ? [{ managerEmployeeId: meId }] : []),
      ...(scope ? [scope] : []),
    ];
    return { tenantId: user.tenantId, isDeleted: false, OR: or };
  }

  private async decide(
    user: AuthenticatedUser,
    subject: { employeeId: string; managerEmployeeId: string | null },
  ) {
    const v = reviewVerdict(
      { employeeId: await this.me(user), canManage: canManage(user) },
      subject,
    );
    if (!v.ok) {
      throw new ForbiddenException(
        v.reason === 'SELF'
          ? {
              code: 'DEVELOPMENT_SELF_REVIEW',
              message: 'You cannot decide your own request.',
            }
          : {
              code: 'DEVELOPMENT_NOT_REVIEWER',
              message: "Only the person's manager or HR can decide this.",
            },
      );
    }
    return v.via;
  }

  // ---- plans ---------------------------------------------------------------------------

  private presentPlan(
    user: AuthenticatedUser,
    p: PlanRow,
    meId: string | null,
  ) {
    const mine = p.employee.userId === user.userId;
    const reviewable =
      p.status === 'SUBMITTED' &&
      reviewVerdict(
        { employeeId: meId, canManage: canManage(user) },
        {
          employeeId: p.employeeId,
          managerEmployeeId: p.employee.managerEmployeeId,
        },
      ).ok;
    return {
      id: p.id,
      employeeId: p.employeeId,
      employeeName: fullName(p.employee),
      title: p.title,
      goal: p.goal,
      status: p.status,
      submittedAt: p.submittedAt,
      reviewedAt: p.reviewedAt,
      reviewNote: p.reviewNote,
      mine,
      canEdit: mine && isPlanEditable(p.status),
      canReview: reviewable,
      items: p.items.map((i) => ({
        id: i.id,
        title: i.title,
        courseId: i.courseId,
        courseTitle: i.course?.publishedVersion?.title ?? i.course?.key ?? null,
        certificationTypeId: i.certificationTypeId,
        certificationTypeName: i.certificationType?.name ?? null,
        targetDate: fromDateColumn(i.targetDate),
      })),
    };
  }

  async listPlans(user: AuthenticatedUser, q: ListPlansDto) {
    const meId = await this.me(user);
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const where: Prisma.DevelopmentPlanWhereInput = {
      tenantId: user.tenantId,
      employee: q.mine
        ? { tenantId: user.tenantId, userId: user.userId }
        : await this.reach(user),
      ...(q.employeeId ? { employeeId: q.employeeId } : {}),
      status: q.status ? (q.status as PlanRow['status']) : { not: 'ARCHIVED' },
    };
    const [rows, total] = await Promise.all([
      this.prisma.developmentPlan.findMany({
        where,
        select: PLAN_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.developmentPlan.count({ where }),
    ]);
    return {
      items: rows.map((r) => this.presentPlan(user, r, meId)),
      total,
      page,
      pageSize,
    };
  }

  private async visiblePlan(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.developmentPlan.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        employee: await this.reach(user),
      },
      select: PLAN_SELECT,
    });
    if (!row) throw new NotFoundException('Plan not found.');
    return row;
  }

  async getPlan(user: AuthenticatedUser, id: string) {
    return this.presentPlan(
      user,
      await this.visiblePlan(user, id),
      await this.me(user),
    );
  }

  private async checkItems(tenantId: string, items: PlanItemDto[]) {
    for (const [index, item] of items.entries()) {
      if (item.courseId && item.certificationTypeId) {
        throw new BadRequestException({
          code: 'DEVELOPMENT_ITEM_ONE_LINK',
          message: 'Link a step to a course or a certificate type, not both.',
          fieldErrors: { [`items.${index}`]: ['Choose one link.'] },
        });
      }
      if (item.targetDate && !isRealDay(item.targetDate)) {
        throw new BadRequestException({
          code: 'DEVELOPMENT_INVALID_DATE',
          message: 'That is not a real date.',
          fieldErrors: { [`items.${index}.targetDate`]: ['Invalid date.'] },
        });
      }
    }
    const courseIds = [...new Set(items.flatMap((i) => i.courseId ?? []))];
    const typeIds = [
      ...new Set(items.flatMap((i) => i.certificationTypeId ?? [])),
    ];
    const [courses, types] = await Promise.all([
      this.prisma.trainingCourse.count({
        where: { tenantId, id: { in: courseIds } },
      }),
      this.prisma.certificationType.count({
        where: { tenantId, id: { in: typeIds } },
      }),
    ]);
    if (courses !== courseIds.length || types !== typeIds.length) {
      throw new BadRequestException({
        code: 'DEVELOPMENT_LINK_NOT_FOUND',
        message: 'A linked course or certificate type does not exist.',
      });
    }
  }

  private itemRows(tenantId: string, planId: string, items: PlanItemDto[]) {
    return items.map((i, position) => ({
      tenantId,
      planId,
      position,
      title: i.title,
      courseId: i.courseId ?? null,
      certificationTypeId: i.certificationTypeId ?? null,
      targetDate: i.targetDate ? toDateColumn(i.targetDate) : null,
    }));
  }

  async createPlan(user: AuthenticatedUser, dto: CreatePlanDto) {
    const employeeId = await this.ownEmployee(user);
    const items = dto.items ?? [];
    await this.checkItems(user.tenantId, items);
    const id = await this.prisma.$transaction(async (tx) => {
      const plan = await tx.developmentPlan.create({
        data: {
          tenantId: user.tenantId,
          employeeId,
          title: dto.title,
          goal: dto.goal ?? null,
          createdById: user.userId,
        },
        select: { id: true },
      });
      await tx.developmentPlanItem.createMany({
        data: this.itemRows(user.tenantId, plan.id, items),
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.PLAN_CREATED,
          entityType: 'DevelopmentPlan',
          entityId: plan.id,
          beforeSnapshot: null,
          afterSnapshot: { title: dto.title, items: items.length },
        },
        tx,
      );
      return plan.id;
    });
    return this.getPlan(user, id);
  }

  private async ownPlan(user: AuthenticatedUser, id: string) {
    const row = await this.visiblePlan(user, id);
    if (row.employee.userId !== user.userId) {
      throw new ForbiddenException({
        code: 'DEVELOPMENT_NOT_YOURS',
        message: 'You can change only your own plan.',
      });
    }
    return row;
  }

  async updatePlan(user: AuthenticatedUser, id: string, dto: UpdatePlanDto) {
    const before = await this.ownPlan(user, id);
    if (!isPlanEditable(before.status)) {
      throw new ConflictException({
        code: 'DEVELOPMENT_PLAN_STATE',
        message: 'Only a draft or a returned plan can be edited.',
      });
    }
    const items = dto.items ?? [];
    await this.checkItems(user.tenantId, items);
    await this.prisma.$transaction(async (tx) => {
      await tx.developmentPlan.updateMany({
        where: { id, tenantId: user.tenantId },
        data: { title: dto.title, goal: dto.goal ?? null },
      });
      await tx.developmentPlanItem.deleteMany({
        where: { planId: id, tenantId: user.tenantId },
      });
      await tx.developmentPlanItem.createMany({
        data: this.itemRows(user.tenantId, id, items),
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.PLAN_UPDATED,
          entityType: 'DevelopmentPlan',
          entityId: id,
          beforeSnapshot: { title: before.title, items: before.items.length },
          afterSnapshot: { title: dto.title, items: items.length },
        },
        tx,
      );
    });
    return this.getPlan(user, id);
  }

  async submitPlan(user: AuthenticatedUser, id: string) {
    const before = await this.ownPlan(user, id);
    if (!isPlanEditable(before.status)) {
      throw new ConflictException({
        code: 'DEVELOPMENT_PLAN_STATE',
        message: 'Only a draft or a returned plan can be submitted.',
      });
    }
    if (before.items.length === 0) {
      throw new BadRequestException({
        code: 'DEVELOPMENT_PLAN_EMPTY',
        message: 'Add at least one step before submitting.',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.developmentPlan.updateMany({
        where: { id, tenantId: user.tenantId },
        data: {
          status: 'SUBMITTED',
          submittedAt: new Date(),
          reviewedById: null,
          reviewedAt: null,
          reviewNote: null,
        },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.PLAN_SUBMITTED,
          entityType: 'DevelopmentPlan',
          entityId: id,
          beforeSnapshot: { status: before.status },
          afterSnapshot: { status: 'SUBMITTED' },
        },
        tx,
      );
    });
    return this.getPlan(user, id);
  }

  async reviewPlan(user: AuthenticatedUser, id: string, dto: ReviewDto) {
    const before = await this.visiblePlan(user, id);
    const via = await this.decide(user, {
      employeeId: before.employeeId,
      managerEmployeeId: before.employee.managerEmployeeId,
    });
    if (before.status !== 'SUBMITTED') {
      throw new ConflictException({
        code: 'DEVELOPMENT_PLAN_STATE',
        message: 'Only a submitted plan can be decided.',
      });
    }
    if (dto.decision === 'REJECT' && !dto.note) {
      throw new BadRequestException({
        code: 'DEVELOPMENT_NOTE_REQUIRED',
        message: 'Say why the plan is being sent back.',
        fieldErrors: { note: ['A reason is required.'] },
      });
    }
    const status = dto.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    await this.prisma.$transaction(async (tx) => {
      const moved = await tx.developmentPlan.updateMany({
        where: { id, tenantId: user.tenantId, status: 'SUBMITTED' },
        data: {
          status,
          reviewedById: user.userId,
          reviewedAt: new Date(),
          reviewNote: dto.note ?? null,
        },
      });
      if (moved.count !== 1) {
        throw new ConflictException({
          code: 'DEVELOPMENT_PLAN_STATE',
          message: 'Only a submitted plan can be decided.',
        });
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.PLAN_REVIEWED,
          entityType: 'DevelopmentPlan',
          entityId: id,
          beforeSnapshot: { status: before.status },
          afterSnapshot: { status, via, note: dto.note ?? null },
        },
        tx,
      );
    });
    return this.getPlan(user, id);
  }

  async archivePlan(user: AuthenticatedUser, id: string) {
    const before = await this.visiblePlan(user, id);
    if (before.employee.userId !== user.userId && !canManage(user)) {
      throw new ForbiddenException({
        code: 'DEVELOPMENT_NOT_YOURS',
        message: 'You can archive only your own plan.',
      });
    }
    if (before.status === 'ARCHIVED') {
      throw new ConflictException({
        code: 'DEVELOPMENT_PLAN_STATE',
        message: 'Already archived.',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.developmentPlan.updateMany({
        where: { id, tenantId: user.tenantId },
        data: { status: 'ARCHIVED' },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.PLAN_ARCHIVED,
          entityType: 'DevelopmentPlan',
          entityId: id,
          beforeSnapshot: { status: before.status },
          afterSnapshot: { status: 'ARCHIVED' },
        },
        tx,
      );
    });
    return this.getPlan(user, id);
  }

  // ---- opportunities -------------------------------------------------------------------

  private presentOpportunity(o: OpportunityRow, applied: string | null) {
    return {
      id: o.id,
      title: o.title,
      description: o.description,
      queueId: o.queueId,
      queueName: o.queue?.name ?? null,
      closesOn: fromDateColumn(o.closesOn),
      status: o.status,
      applicationCount: o._count.applications,
      myApplicationStatus: applied,
    };
  }

  async listOpportunities(user: AuthenticatedUser, q: ListOpportunitiesDto) {
    const meId = await this.me(user);
    const status = q.status
      ? (q.status as OpportunityRow['status'])
      : canManage(user)
        ? undefined
        : 'OPEN';
    const rows = await this.prisma.internalOpportunity.findMany({
      where: { tenantId: user.tenantId, ...(status ? { status } : {}) },
      select: OPPORTUNITY_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: 200,
    });
    const mine = meId
      ? await this.prisma.opportunityApplication.findMany({
          where: {
            tenantId: user.tenantId,
            employeeId: meId,
            opportunityId: { in: rows.map((r) => r.id) },
          },
          select: { opportunityId: true, status: true },
        })
      : [];
    const byOpp = new Map(mine.map((m) => [m.opportunityId, m.status]));
    return {
      items: rows.map((r) =>
        this.presentOpportunity(r, byOpp.get(r.id) ?? null),
      ),
    };
  }

  async createOpportunity(user: AuthenticatedUser, dto: CreateOpportunityDto) {
    if (dto.closesOn && !isRealDay(dto.closesOn)) {
      throw new BadRequestException({
        code: 'DEVELOPMENT_INVALID_DATE',
        message: 'That is not a real date.',
        fieldErrors: { closesOn: ['Invalid date.'] },
      });
    }
    if (dto.queueId) {
      const queue = await this.prisma.workQueue.findFirst({
        where: { id: dto.queueId, tenantId: user.tenantId },
        select: { id: true },
      });
      if (!queue) throw new NotFoundException('Queue not found.');
    }
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.internalOpportunity.create({
        data: {
          tenantId: user.tenantId,
          title: dto.title,
          description: dto.description ?? null,
          queueId: dto.queueId ?? null,
          closesOn: dto.closesOn ? toDateColumn(dto.closesOn) : null,
          createdById: user.userId,
        },
        select: OPPORTUNITY_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.OPPORTUNITY_CREATED,
          entityType: 'InternalOpportunity',
          entityId: row.id,
          beforeSnapshot: null,
          afterSnapshot: { title: dto.title },
        },
        tx,
      );
      return this.presentOpportunity(row, null);
    });
  }

  async setOpportunityOpen(user: AuthenticatedUser, id: string, open: boolean) {
    const before = await this.prisma.internalOpportunity.findFirst({
      where: { id, tenantId: user.tenantId },
      select: { status: true },
    });
    if (!before) throw new NotFoundException('Opportunity not found.');
    const status = open ? 'OPEN' : 'CLOSED';
    if (before.status === status) {
      throw new ConflictException({
        code: 'DEVELOPMENT_OPPORTUNITY_STATE',
        message: open ? 'Already open.' : 'Already closed.',
      });
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.internalOpportunity.updateMany({
        where: { id, tenantId: user.tenantId },
        data: { status },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.OPPORTUNITY_STATE,
          entityType: 'InternalOpportunity',
          entityId: id,
          beforeSnapshot: { status: before.status },
          afterSnapshot: { status },
        },
        tx,
      );
      const row = await tx.internalOpportunity.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: OPPORTUNITY_SELECT,
      });
      return this.presentOpportunity(row, null);
    });
  }

  // ---- applications --------------------------------------------------------------------

  private presentApplication(
    user: AuthenticatedUser,
    a: ApplicationRow,
    meId: string | null,
  ) {
    return {
      id: a.id,
      opportunityId: a.opportunityId,
      opportunityTitle: a.opportunity.title,
      employeeId: a.employeeId,
      employeeName: fullName(a.employee),
      status: a.status,
      note: a.note,
      reviewedAt: a.reviewedAt,
      reviewNote: a.reviewNote,
      mine: a.employee.userId === user.userId,
      canReview:
        a.status === 'APPLIED' &&
        reviewVerdict(
          { employeeId: meId, canManage: canManage(user) },
          {
            employeeId: a.employeeId,
            managerEmployeeId: a.employee.managerEmployeeId,
          },
        ).ok,
    };
  }

  async listApplications(user: AuthenticatedUser, q: ListApplicationsDto) {
    const meId = await this.me(user);
    const rows = await this.prisma.opportunityApplication.findMany({
      where: {
        tenantId: user.tenantId,
        employee: q.mine
          ? { tenantId: user.tenantId, userId: user.userId }
          : await this.reach(user),
        ...(q.opportunityId ? { opportunityId: q.opportunityId } : {}),
        ...(q.status ? { status: q.status as ApplicationRow['status'] } : {}),
      },
      select: APPLICATION_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: 500,
    });
    return { items: rows.map((r) => this.presentApplication(user, r, meId)) };
  }

  private async applicationById(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.opportunityApplication.findFirst({
      where: { id, tenantId: user.tenantId, employee: await this.reach(user) },
      select: APPLICATION_SELECT,
    });
    if (!row) throw new NotFoundException('Application not found.');
    return this.presentApplication(user, row, await this.me(user));
  }

  async apply(user: AuthenticatedUser, opportunityId: string, dto: ApplyDto) {
    const employeeId = await this.ownEmployee(user);
    const opp = await this.prisma.internalOpportunity.findFirst({
      where: { id: opportunityId, tenantId: user.tenantId },
      select: { status: true, closesOn: true },
    });
    if (!opp) throw new NotFoundException('Opportunity not found.');
    const today = await this.today(user.tenantId);
    const lastDay = fromDateColumn(opp.closesOn);
    if (opp.status !== 'OPEN' || (lastDay !== null && lastDay < today)) {
      throw new ConflictException({
        code: 'DEVELOPMENT_OPPORTUNITY_CLOSED',
        message: 'This opportunity is closed.',
      });
    }
    const existing = await this.prisma.opportunityApplication.findFirst({
      where: { opportunityId, employeeId, tenantId: user.tenantId },
      select: { id: true, status: true },
    });
    if (existing && existing.status !== 'WITHDRAWN') {
      throw new ConflictException({
        code: 'DEVELOPMENT_ALREADY_APPLIED',
        message: 'You have already applied.',
      });
    }
    const id = await this.prisma.$transaction(async (tx) => {
      const row = existing
        ? await tx.opportunityApplication.update({
            where: { id: existing.id },
            data: {
              status: 'APPLIED',
              note: dto.note ?? null,
              reviewedById: null,
              reviewedAt: null,
              reviewNote: null,
            },
            select: { id: true },
          })
        : await tx.opportunityApplication.create({
            data: {
              tenantId: user.tenantId,
              opportunityId,
              employeeId,
              note: dto.note ?? null,
            },
            select: { id: true },
          });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.APPLIED,
          entityType: 'OpportunityApplication',
          entityId: row.id,
          beforeSnapshot: existing ? { status: existing.status } : null,
          afterSnapshot: { status: 'APPLIED', opportunityId },
        },
        tx,
      );
      return row.id;
    });
    return this.applicationById(user, id);
  }

  async withdraw(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.opportunityApplication.findFirst({
      where: { id, tenantId: user.tenantId },
      select: { status: true, employee: { select: { userId: true } } },
    });
    if (!row || row.employee.userId !== user.userId) {
      throw new NotFoundException('Application not found.');
    }
    if (row.status !== 'APPLIED') {
      throw new ConflictException({
        code: 'DEVELOPMENT_APPLICATION_STATE',
        message: 'Only an undecided application can be withdrawn.',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.opportunityApplication.updateMany({
        where: { id, tenantId: user.tenantId, status: 'APPLIED' },
        data: { status: 'WITHDRAWN' },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.WITHDRAWN,
          entityType: 'OpportunityApplication',
          entityId: id,
          beforeSnapshot: { status: 'APPLIED' },
          afterSnapshot: { status: 'WITHDRAWN' },
        },
        tx,
      );
    });
    return this.applicationById(user, id);
  }

  async reviewApplication(user: AuthenticatedUser, id: string, dto: ReviewDto) {
    const row = await this.prisma.opportunityApplication.findFirst({
      where: { id, tenantId: user.tenantId, employee: await this.reach(user) },
      select: {
        status: true,
        employeeId: true,
        employee: { select: { managerEmployeeId: true } },
      },
    });
    if (!row) throw new NotFoundException('Application not found.');
    const via = await this.decide(user, {
      employeeId: row.employeeId,
      managerEmployeeId: row.employee.managerEmployeeId,
    });
    if (row.status !== 'APPLIED') {
      throw new ConflictException({
        code: 'DEVELOPMENT_APPLICATION_STATE',
        message: 'Only an undecided application can be decided.',
      });
    }
    if (dto.decision === 'REJECT' && !dto.note) {
      throw new BadRequestException({
        code: 'DEVELOPMENT_NOTE_REQUIRED',
        message: 'Say why the application is declined.',
        fieldErrors: { note: ['A reason is required.'] },
      });
    }
    const status = dto.decision === 'APPROVE' ? 'APPROVED' : 'DECLINED';
    await this.prisma.$transaction(async (tx) => {
      const moved = await tx.opportunityApplication.updateMany({
        where: { id, tenantId: user.tenantId, status: 'APPLIED' },
        data: {
          status,
          reviewedById: user.userId,
          reviewedAt: new Date(),
          reviewNote: dto.note ?? null,
        },
      });
      if (moved.count !== 1) {
        throw new ConflictException({
          code: 'DEVELOPMENT_APPLICATION_STATE',
          message: 'Only an undecided application can be decided.',
        });
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.APPLICATION_REVIEWED,
          entityType: 'OpportunityApplication',
          entityId: id,
          beforeSnapshot: { status: row.status },
          afterSnapshot: { status, via, note: dto.note ?? null },
        },
        tx,
      );
    });
    return this.applicationById(user, id);
  }
}
