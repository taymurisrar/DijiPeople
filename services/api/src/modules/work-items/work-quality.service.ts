import { createHash } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  SecurityPrivilege,
  WorkQualityOutcome,
  WorkQualityReviewStatus,
  WorkQualityVersionStatus,
} from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { employeeScopeWhere } from '../../common/security/employee-scope';
import { AuditService } from '../audit/audit.service';
import type {
  CreateAdHocReviewDto,
  CreateDefectCategoryDto,
  CreateQualityRubricDto,
  CreateSamplingPlanDto,
  DrawSampleDto,
  ListQualityRubricsDto,
  ListReviewsDto,
  QualityMetricsDto,
  SubmitReviewDto,
  UpdateDefectCategoryDto,
  UpdateQualityRubricDto,
  UpdateQualityRubricVersionDto,
  UpdateSamplingPlanDto,
  WaiveReviewDto,
} from './dto/work-quality.dto';
import { WorkItemsService } from './work-items.service';
import {
  figures,
  isSampled,
  rate,
  tally,
  validateReviewSubmission,
  validateRubricDefinition,
  type ReviewFact,
  type RubricDefinition,
} from './work-quality-math';

/*
 * DP-MASTER WP-37.S1. Quality contracts: versioned rubrics, sampling plans, review
 * outcomes and quality figures.
 *
 * What this deliberately is not: a score of people. Figures are shares of REVIEWED
 * samples (see work-quality-math.ts), reported side by side with no composite, grouped
 * by plan, rubric, work type or team - never ranked per person. A sample nobody has
 * reviewed is Unavailable, not a failure.
 *
 * Who sees what: rubrics, plans and the defect taxonomy are configuration and follow
 * the work-quality.read privilege. A REVIEW is about someone's work, so it follows the
 * reader's access level on employees: it is visible to whoever reaches the person whose
 * work it judged, and to whoever sampled or reviewed it. Reviews outside that reach are
 * not counted into a figure the caller can see.
 *
 * Integrity: a published rubric version is never edited; a review pins the version it
 * was scored against. A submitted review is immutable. A reviewer may not review work
 * they did, owned or contributed to. Every query filters tenantId from the caller.
 */
const AUDIT = {
  RUBRIC_CREATED: 'WORK_QUALITY_RUBRIC_CREATED',
  RUBRIC_UPDATED: 'WORK_QUALITY_RUBRIC_UPDATED',
  VERSION_DRAFTED: 'WORK_QUALITY_RUBRIC_VERSION_DRAFTED',
  VERSION_EDITED: 'WORK_QUALITY_RUBRIC_VERSION_EDITED',
  VERSION_PUBLISHED: 'WORK_QUALITY_RUBRIC_VERSION_PUBLISHED',
  CATEGORY_CREATED: 'WORK_QUALITY_DEFECT_CATEGORY_CREATED',
  CATEGORY_UPDATED: 'WORK_QUALITY_DEFECT_CATEGORY_UPDATED',
  PLAN_CREATED: 'WORK_QUALITY_PLAN_CREATED',
  PLAN_UPDATED: 'WORK_QUALITY_PLAN_UPDATED',
  SAMPLE_DRAWN: 'WORK_QUALITY_SAMPLE_DRAWN',
  REVIEW_CREATED: 'WORK_QUALITY_REVIEW_CREATED',
  REVIEW_SUBMITTED: 'WORK_QUALITY_REVIEW_SUBMITTED',
  REVIEW_WAIVED: 'WORK_QUALITY_REVIEW_WAIVED',
} as const;

const MAX_PERIOD_DAYS = 366;
const ELIGIBLE_CAP = 5_000;
const METRIC_ROW_CAP = 20_000;
const DEFAULT_PAGE_SIZE = 25;

const VERSION_SELECT = {
  id: true,
  version: true,
  status: true,
  definition: true,
  checksum: true,
  publishedAt: true,
  createdAt: true,
} satisfies Prisma.WorkQualityRubricVersionSelect;

const PLAN_SELECT = {
  id: true,
  key: true,
  name: true,
  rubricId: true,
  workTypeKey: true,
  teamId: true,
  queueId: true,
  ratePercent: true,
  isActive: true,
  version: true,
  createdAt: true,
  rubric: { select: { key: true, name: true } },
} satisfies Prisma.WorkQualitySamplingPlanSelect;

const REVIEW_SELECT = {
  id: true,
  workItemId: true,
  planId: true,
  rubricVersionId: true,
  subjectEmployeeId: true,
  status: true,
  outcome: true,
  defectCategoryKey: true,
  results: true,
  note: true,
  waivedReason: true,
  sampledById: true,
  reviewerUserId: true,
  reviewedAt: true,
  version: true,
  createdAt: true,
  workItem: { select: { id: true, title: true, status: true } },
  plan: { select: { key: true, name: true } },
  rubricVersion: {
    select: {
      version: true,
      definition: true,
      rubric: { select: { id: true, key: true, name: true } },
    },
  },
} satisfies Prisma.WorkQualityReviewSelect;

type ReviewRow = Prisma.WorkQualityReviewGetPayload<{
  select: typeof REVIEW_SELECT;
}>;

function problem(code: string, message: string): never {
  throw new BadRequestException({ code, message });
}
function conflict(code: string, message: string): never {
  throw new ConflictException({ code, message });
}
function checksum(definition: unknown): string {
  return createHash('sha256').update(JSON.stringify(definition)).digest('hex');
}

@Injectable()
export class WorkQualityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly items: WorkItemsService,
  ) {}

  // ================================================================ rubrics

  async listRubrics(user: AuthenticatedUser, q: ListQualityRubricsDto) {
    const rows = await this.prisma.workQualityRubric.findMany({
      where: {
        tenantId: user.tenantId,
        ...(q.activeOnly ? { isActive: true } : {}),
      },
      orderBy: { key: 'asc' },
      take: 500,
      select: {
        id: true,
        key: true,
        name: true,
        description: true,
        isActive: true,
        versions: {
          orderBy: { version: 'desc' },
          select: { id: true, version: true, status: true, publishedAt: true },
        },
      },
    });
    return rows.map(({ versions, ...r }) => ({
      ...r,
      latestPublishedVersion:
        versions.find((v) => v.status === 'PUBLISHED')?.version ?? null,
      hasDraft: versions.some((v) => v.status === 'DRAFT'),
    }));
  }

  async getRubric(user: AuthenticatedUser, id: string) {
    const rubric = await this.prisma.workQualityRubric.findFirst({
      where: { id, tenantId: user.tenantId },
      select: {
        id: true,
        key: true,
        name: true,
        description: true,
        isActive: true,
        versions: { orderBy: { version: 'desc' }, select: VERSION_SELECT },
      },
    });
    if (!rubric) throw new NotFoundException('Rubric was not found.');
    return rubric;
  }

  async createRubric(user: AuthenticatedUser, dto: CreateQualityRubricDto) {
    const definition = dto.definition ?? { criteria: [] };
    if (dto.definition) this.assertDefinition(dto.definition);
    const taken = await this.prisma.workQualityRubric.findFirst({
      where: { tenantId: user.tenantId, key: dto.key },
      select: { id: true },
    });
    if (taken) conflict('WORK_QUALITY_KEY_TAKEN', 'That rubric key is in use.');
    const id = await this.prisma.$transaction(async (tx) => {
      const created = await tx.workQualityRubric.create({
        data: {
          tenantId: user.tenantId,
          key: dto.key,
          name: dto.name,
          description: dto.description?.trim() || null,
          createdById: user.userId,
          updatedById: user.userId,
          versions: {
            create: {
              tenantId: user.tenantId,
              version: 1,
              status: WorkQualityVersionStatus.DRAFT,
              definition: definition as Prisma.InputJsonValue,
              createdById: user.userId,
            },
          },
        },
        select: { id: true },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.RUBRIC_CREATED,
          entityType: 'WorkQualityRubric',
          entityId: created.id,
          afterSnapshot: { key: dto.key, name: dto.name },
        },
        tx,
      );
      return created.id;
    });
    return this.getRubric(user, id);
  }

  async updateRubric(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateQualityRubricDto,
  ) {
    const before = await this.getRubric(user, id);
    const data = {
      ...(dto.name !== undefined ? { name: dto.name } : {}),
      ...(dto.description !== undefined
        ? { description: dto.description.trim() || null }
        : {}),
      ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
    };
    await this.prisma.$transaction(async (tx) => {
      await tx.workQualityRubric.updateMany({
        where: { id, tenantId: user.tenantId },
        data: { ...data, updatedById: user.userId },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.RUBRIC_UPDATED,
          entityType: 'WorkQualityRubric',
          entityId: id,
          beforeSnapshot: {
            name: before.name,
            description: before.description,
            isActive: before.isActive,
          },
          afterSnapshot: data,
        },
        tx,
      );
    });
    return this.getRubric(user, id);
  }

  /** Starts the next draft as a copy of the latest version. One draft at a time. */
  async createDraft(user: AuthenticatedUser, rubricId: string) {
    await this.prisma.$transaction(async (tx) => {
      await this.lockRubric(tx, user.tenantId, rubricId);
      const versions = await tx.workQualityRubricVersion.findMany({
        where: { rubricId, tenantId: user.tenantId },
        orderBy: { version: 'desc' },
        select: { version: true, status: true, definition: true },
      });
      if (versions.some((v) => v.status === 'DRAFT')) {
        conflict(
          'WORK_QUALITY_DRAFT_EXISTS',
          'This rubric already has a draft. Edit or publish it first.',
        );
      }
      const latest = versions[0];
      const created = await tx.workQualityRubricVersion.create({
        data: {
          tenantId: user.tenantId,
          rubricId,
          version: (latest?.version ?? 0) + 1,
          status: WorkQualityVersionStatus.DRAFT,
          definition: (latest?.definition ?? {
            criteria: [],
          }) as Prisma.InputJsonValue,
          createdById: user.userId,
        },
        select: { id: true, version: true },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.VERSION_DRAFTED,
          entityType: 'WorkQualityRubricVersion',
          entityId: created.id,
          afterSnapshot: { rubricId, version: created.version },
        },
        tx,
      );
    });
    return this.getRubric(user, rubricId);
  }

  async updateDraft(
    user: AuthenticatedUser,
    rubricId: string,
    versionId: string,
    dto: UpdateQualityRubricVersionDto,
  ) {
    this.assertDefinition(dto.definition);
    await this.prisma.$transaction(async (tx) => {
      await this.lockRubric(tx, user.tenantId, rubricId);
      const version = await this.findVersion(
        tx,
        user.tenantId,
        rubricId,
        versionId,
      );
      if (version.status !== 'DRAFT') {
        conflict(
          'WORK_QUALITY_VERSION_IMMUTABLE',
          'A published version cannot be edited. Start a new draft instead.',
        );
      }
      await tx.workQualityRubricVersion.updateMany({
        where: { id: versionId, tenantId: user.tenantId, status: 'DRAFT' },
        data: { definition: dto.definition as Prisma.InputJsonValue },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.VERSION_EDITED,
          entityType: 'WorkQualityRubricVersion',
          entityId: versionId,
          afterSnapshot: { rubricId, version: version.version },
        },
        tx,
      );
    });
    return this.getRubric(user, rubricId);
  }

  async publish(user: AuthenticatedUser, rubricId: string, versionId: string) {
    await this.prisma.$transaction(async (tx) => {
      const rubric = await this.lockRubric(tx, user.tenantId, rubricId);
      if (!rubric.isActive) {
        conflict(
          'WORK_QUALITY_RUBRIC_INACTIVE',
          'An inactive rubric cannot publish a version.',
        );
      }
      const version = await this.findVersion(
        tx,
        user.tenantId,
        rubricId,
        versionId,
      );
      if (version.status !== 'DRAFT') {
        conflict(
          'WORK_QUALITY_VERSION_IMMUTABLE',
          'Only a draft can be published.',
        );
      }
      this.assertDefinition(version.definition);
      const flipped = await tx.workQualityRubricVersion.updateMany({
        where: { id: versionId, tenantId: user.tenantId, status: 'DRAFT' },
        data: {
          status: WorkQualityVersionStatus.PUBLISHED,
          checksum: checksum(version.definition),
          publishedAt: new Date(),
          publishedById: user.userId,
        },
      });
      if (flipped.count !== 1) {
        conflict(
          'WORK_QUALITY_VERSION_IMMUTABLE',
          'Only a draft can be published.',
        );
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.VERSION_PUBLISHED,
          entityType: 'WorkQualityRubricVersion',
          entityId: versionId,
          afterSnapshot: { rubricId, version: version.version },
        },
        tx,
      );
    });
    return this.getRubric(user, rubricId);
  }

  // ====================================================== defect categories

  listCategories(user: AuthenticatedUser) {
    return this.prisma.workQualityDefectCategory.findMany({
      where: { tenantId: user.tenantId },
      orderBy: { key: 'asc' },
      take: 500,
      select: {
        id: true,
        key: true,
        name: true,
        description: true,
        isActive: true,
      },
    });
  }

  async createCategory(user: AuthenticatedUser, dto: CreateDefectCategoryDto) {
    const taken = await this.prisma.workQualityDefectCategory.findFirst({
      where: { tenantId: user.tenantId, key: dto.key },
      select: { id: true },
    });
    if (taken)
      conflict('WORK_QUALITY_KEY_TAKEN', 'That category key is in use.');
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.workQualityDefectCategory.create({
        data: {
          tenantId: user.tenantId,
          key: dto.key,
          name: dto.name,
          description: dto.description?.trim() || null,
          createdById: user.userId,
        },
        select: {
          id: true,
          key: true,
          name: true,
          description: true,
          isActive: true,
        },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.CATEGORY_CREATED,
          entityType: 'WorkQualityDefectCategory',
          entityId: created.id,
          afterSnapshot: { key: created.key, name: created.name },
        },
        tx,
      );
      return created;
    });
  }

  async updateCategory(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateDefectCategoryDto,
  ) {
    const before = await this.prisma.workQualityDefectCategory.findFirst({
      where: { id, tenantId: user.tenantId },
      select: {
        id: true,
        key: true,
        name: true,
        description: true,
        isActive: true,
      },
    });
    if (!before) throw new NotFoundException('Defect category was not found.');
    const data = {
      ...(dto.name !== undefined ? { name: dto.name } : {}),
      ...(dto.description !== undefined
        ? { description: dto.description.trim() || null }
        : {}),
      ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
    };
    return this.prisma.$transaction(async (tx) => {
      await tx.workQualityDefectCategory.updateMany({
        where: { id, tenantId: user.tenantId },
        data,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.CATEGORY_UPDATED,
          entityType: 'WorkQualityDefectCategory',
          entityId: id,
          beforeSnapshot: before,
          afterSnapshot: { ...before, ...data },
        },
        tx,
      );
      return { ...before, ...data };
    });
  }

  // ======================================================== sampling plans

  listPlans(user: AuthenticatedUser) {
    return this.prisma.workQualitySamplingPlan.findMany({
      where: { tenantId: user.tenantId },
      orderBy: { key: 'asc' },
      take: 500,
      select: PLAN_SELECT,
    });
  }

  async createPlan(user: AuthenticatedUser, dto: CreateSamplingPlanDto) {
    await this.assertRubric(user.tenantId, dto.rubricId);
    await this.assertPlanScope(user.tenantId, dto);
    const taken = await this.prisma.workQualitySamplingPlan.findFirst({
      where: { tenantId: user.tenantId, key: dto.key },
      select: { id: true },
    });
    if (taken) conflict('WORK_QUALITY_KEY_TAKEN', 'That plan key is in use.');
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.workQualitySamplingPlan.create({
        data: {
          tenantId: user.tenantId,
          key: dto.key,
          name: dto.name,
          rubricId: dto.rubricId,
          workTypeKey: dto.workTypeKey ?? null,
          teamId: dto.teamId ?? null,
          queueId: dto.queueId ?? null,
          ratePercent: dto.ratePercent,
          createdById: user.userId,
          updatedById: user.userId,
        },
        select: PLAN_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.PLAN_CREATED,
          entityType: 'WorkQualitySamplingPlan',
          entityId: created.id,
          afterSnapshot: { ...created },
        },
        tx,
      );
      return created;
    });
  }

  async updatePlan(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateSamplingPlanDto,
  ) {
    const before = await this.prisma.workQualitySamplingPlan.findFirst({
      where: { id, tenantId: user.tenantId },
      select: PLAN_SELECT,
    });
    if (!before) throw new NotFoundException('Sampling plan was not found.');
    if (dto.rubricId) await this.assertRubric(user.tenantId, dto.rubricId);
    const data = {
      ...(dto.name !== undefined ? { name: dto.name } : {}),
      ...(dto.rubricId !== undefined ? { rubricId: dto.rubricId } : {}),
      ...(dto.ratePercent !== undefined
        ? { ratePercent: dto.ratePercent }
        : {}),
      ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
    };
    return this.prisma.$transaction(async (tx) => {
      const changed = await tx.workQualitySamplingPlan.updateMany({
        where: { id, tenantId: user.tenantId, version: dto.expectedVersion },
        data: { ...data, updatedById: user.userId, version: { increment: 1 } },
      });
      if (changed.count !== 1) {
        conflict(
          'WORK_QUALITY_PLAN_CHANGED',
          'The plan was changed by someone else. Reload and try again.',
        );
      }
      const after = await tx.workQualitySamplingPlan.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: PLAN_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.PLAN_UPDATED,
          entityType: 'WorkQualitySamplingPlan',
          entityId: id,
          beforeSnapshot: { ...before },
          afterSnapshot: { ...after },
        },
        tx,
      );
      return after;
    });
  }

  /**
   * Draws the plan's sample from the work FINISHED in the period. Deterministic and
   * idempotent: an item is in or out by sampleBucket, and an item already sampled by
   * this plan is skipped by the database's unique key, so a redraw or two concurrent
   * draws add nothing twice.
   */
  async draw(user: AuthenticatedUser, planId: string, dto: DrawSampleDto) {
    const { from, to } = this.period(dto.from, dto.to);
    const plan = await this.prisma.workQualitySamplingPlan.findFirst({
      where: { id: planId, tenantId: user.tenantId },
      select: {
        id: true,
        isActive: true,
        rubricId: true,
        workTypeKey: true,
        teamId: true,
        queueId: true,
        ratePercent: true,
        rubric: { select: { isActive: true } },
      },
    });
    if (!plan) throw new NotFoundException('Sampling plan was not found.');
    if (!plan.isActive || !plan.rubric.isActive) {
      conflict(
        'WORK_QUALITY_PLAN_INACTIVE',
        'An inactive plan cannot draw a sample.',
      );
    }
    const version = await this.prisma.workQualityRubricVersion.findFirst({
      where: {
        tenantId: user.tenantId,
        rubricId: plan.rubricId,
        status: 'PUBLISHED',
      },
      orderBy: { version: 'desc' },
      select: { id: true },
    });
    if (!version) {
      conflict(
        'WORK_QUALITY_NO_PUBLISHED_VERSION',
        'Publish a version of the rubric before drawing a sample.',
      );
    }
    const visible = await this.items.visibilityFilter(user);
    if (visible === null)
      throw new NotFoundException('Sampling plan was not found.');
    const eligible = await this.prisma.workItem.findMany({
      where: {
        AND: [
          {
            tenantId: user.tenantId,
            status: 'DONE',
            completedAt: { gte: from, lte: to },
            ...(plan.workTypeKey ? { workTypeKey: plan.workTypeKey } : {}),
            ...(plan.teamId ? { teamId: plan.teamId } : {}),
            ...(plan.queueId ? { queueId: plan.queueId } : {}),
          },
          visible,
        ],
      },
      select: { id: true, ownerEmployeeId: true },
      take: ELIGIBLE_CAP + 1,
    });
    if (eligible.length > ELIGIBLE_CAP) {
      problem(
        'WORK_QUALITY_RANGE_TOO_LARGE',
        'That period holds too much finished work to sample at once. Draw a shorter period.',
      );
    }
    const chosen = eligible.filter((w) =>
      isSampled(plan.id, w.id, plan.ratePercent),
    );
    const created = chosen.length
      ? await this.prisma.$transaction(async (tx) => {
          const result = await tx.workQualityReview.createMany({
            data: chosen.map((w) => ({
              tenantId: user.tenantId,
              workItemId: w.id,
              planId: plan.id,
              rubricVersionId: version.id,
              subjectEmployeeId: w.ownerEmployeeId,
              sampledById: user.userId,
            })),
            skipDuplicates: true,
          });
          return result.count;
        })
      : 0;
    await this.audit.log({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: AUDIT.SAMPLE_DRAWN,
      entityType: 'WorkQualitySamplingPlan',
      entityId: plan.id,
      afterSnapshot: {
        from,
        to,
        eligible: eligible.length,
        sampled: chosen.length,
        created,
      },
    });
    return {
      eligible: eligible.length,
      sampled: chosen.length,
      created,
      alreadySampled: chosen.length - created,
    };
  }

  // ================================================================ reviews

  /** Whose reviews the caller may see; the one clause the list, detail and metrics share. */
  private async accessWhere(
    user: AuthenticatedUser,
  ): Promise<Prisma.WorkQualityReviewWhereInput> {
    const own: Prisma.WorkQualityReviewWhereInput[] = [
      { sampledById: user.userId },
      { reviewerUserId: user.userId },
    ];
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    if (scope === null) return { OR: own };
    if (Object.keys(scope).length === 0) return {};
    const people = await this.prisma.employee.findMany({
      where: { AND: [{ tenantId: user.tenantId }, scope] },
      select: { id: true },
      take: 10_000,
    });
    return {
      OR: [...own, { subjectEmployeeId: { in: people.map((p) => p.id) } }],
    };
  }

  private async present(user: AuthenticatedUser, rows: ReviewRow[]) {
    const ids = [
      ...new Set(
        rows.map((r) => r.subjectEmployeeId).filter((x): x is string => !!x),
      ),
    ];
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    const people =
      ids.length && scope
        ? await this.prisma.employee.findMany({
            where: {
              AND: [{ tenantId: user.tenantId, id: { in: ids } }, scope],
            },
            select: { id: true, firstName: true, lastName: true },
          })
        : [];
    const names = new Map(
      people.map((p) => [p.id, `${p.firstName} ${p.lastName}`.trim()]),
    );
    return rows.map(({ rubricVersion, ...r }) => ({
      ...r,
      subjectName: r.subjectEmployeeId
        ? (names.get(r.subjectEmployeeId) ?? null)
        : null,
      rubric: {
        id: rubricVersion.rubric.id,
        key: rubricVersion.rubric.key,
        name: rubricVersion.rubric.name,
        version: rubricVersion.version,
        criteria: (rubricVersion.definition as unknown as RubricDefinition)
          .criteria,
      },
    }));
  }

  private async visibleRow(user: AuthenticatedUser, id: string) {
    const access = await this.accessWhere(user);
    const row = await this.prisma.workQualityReview.findFirst({
      where: { AND: [{ id, tenantId: user.tenantId }, access] },
      select: REVIEW_SELECT,
    });
    if (!row) throw new NotFoundException('Review was not found.');
    return row;
  }

  async listReviews(user: AuthenticatedUser, q: ListReviewsDto) {
    const access = await this.accessWhere(user);
    const where: Prisma.WorkQualityReviewWhereInput = {
      AND: [
        { tenantId: user.tenantId },
        access,
        ...(q.status ? [{ status: q.status as WorkQualityReviewStatus }] : []),
        ...(q.outcome ? [{ outcome: q.outcome as WorkQualityOutcome }] : []),
        ...(q.planId ? [{ planId: q.planId }] : []),
        ...(q.workItemId ? [{ workItemId: q.workItemId }] : []),
      ],
    };
    const pageSize = q.pageSize ?? DEFAULT_PAGE_SIZE;
    const page = q.page ?? 1;
    const [total, rows] = await Promise.all([
      this.prisma.workQualityReview.count({ where }),
      this.prisma.workQualityReview.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: REVIEW_SELECT,
      }),
    ]);
    return { total, page, pageSize, items: await this.present(user, rows) };
  }

  async findReview(user: AuthenticatedUser, id: string) {
    const row = await this.visibleRow(user, id);
    return (await this.present(user, [row]))[0];
  }

  /** An ad hoc sample of one work item, outside any plan. */
  async createAdHoc(user: AuthenticatedUser, dto: CreateAdHocReviewDto) {
    await this.assertRubric(user.tenantId, dto.rubricId);
    const version = await this.prisma.workQualityRubricVersion.findFirst({
      where: {
        tenantId: user.tenantId,
        rubricId: dto.rubricId,
        status: 'PUBLISHED',
      },
      orderBy: { version: 'desc' },
      select: { id: true },
    });
    if (!version) {
      conflict(
        'WORK_QUALITY_NO_PUBLISHED_VERSION',
        'Publish a version of the rubric before sampling with it.',
      );
    }
    const visible = await this.items.visibilityFilter(user);
    const item =
      visible === null
        ? null
        : await this.prisma.workItem.findFirst({
            where: {
              AND: [{ tenantId: user.tenantId, id: dto.workItemId }, visible],
            },
            select: { id: true, ownerEmployeeId: true },
          });
    if (!item) throw new NotFoundException('Work item not found.');
    // One open ad hoc sample of an item at a time: repeating one would weigh the same
    // work twice in a figure (the plan draw is held to this by its unique key).
    const open = await this.prisma.workQualityReview.findFirst({
      where: {
        tenantId: user.tenantId,
        workItemId: item.id,
        planId: null,
        status: 'PENDING',
      },
      select: { id: true },
    });
    if (open) {
      conflict(
        'WORK_QUALITY_ALREADY_SAMPLED',
        'That work already has an ad hoc sample waiting for review.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.workQualityReview.create({
        data: {
          tenantId: user.tenantId,
          workItemId: item.id,
          rubricVersionId: version.id,
          subjectEmployeeId: item.ownerEmployeeId,
          sampledById: user.userId,
        },
        select: REVIEW_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.REVIEW_CREATED,
          entityType: 'WorkQualityReview',
          entityId: created.id,
          afterSnapshot: { workItemId: item.id, rubricVersionId: version.id },
        },
        tx,
      );
      return (await this.present(user, [created]))[0];
    });
  }

  async submit(user: AuthenticatedUser, id: string, dto: SubmitReviewDto) {
    const row = await this.visibleRow(user, id);
    this.assertOpen(row);
    await this.assertNotOwnWork(user, row);
    const definition = row.rubricVersion
      .definition as unknown as RubricDefinition;
    const issues = validateReviewSubmission(definition, {
      outcome: dto.outcome,
      results: dto.results,
      defectCategoryKey: dto.defectCategoryKey,
      note: dto.note,
    });
    if (issues.length) problem('WORK_QUALITY_REVIEW_INVALID', issues.join(' '));
    if (dto.defectCategoryKey) {
      const category = await this.prisma.workQualityDefectCategory.findFirst({
        where: {
          tenantId: user.tenantId,
          key: dto.defectCategoryKey,
          isActive: true,
        },
        select: { id: true },
      });
      if (!category) {
        problem(
          'WORK_QUALITY_CATEGORY_INVALID',
          'That defect category was not found.',
        );
      }
    }
    return this.prisma.$transaction(async (tx) => {
      const changed = await tx.workQualityReview.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          status: 'PENDING',
          version: dto.expectedVersion,
        },
        data: {
          status: WorkQualityReviewStatus.REVIEWED,
          outcome: dto.outcome as WorkQualityOutcome,
          defectCategoryKey: dto.defectCategoryKey ?? null,
          results: dto.results.map((r) => ({
            key: r.key,
            result: r.result,
          })) as Prisma.InputJsonValue,
          note: dto.note?.trim() || null,
          reviewerUserId: user.userId,
          reviewedAt: new Date(),
          version: { increment: 1 },
        },
      });
      if (changed.count !== 1) this.closedOrChanged();
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.REVIEW_SUBMITTED,
          entityType: 'WorkQualityReview',
          entityId: id,
          beforeSnapshot: { status: row.status },
          afterSnapshot: {
            status: 'REVIEWED',
            outcome: dto.outcome,
            defectCategoryKey: dto.defectCategoryKey ?? null,
            workItemId: row.workItemId,
          },
        },
        tx,
      );
      const after = await tx.workQualityReview.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: REVIEW_SELECT,
      });
      return (await this.present(user, [after]))[0];
    });
  }

  async waive(user: AuthenticatedUser, id: string, dto: WaiveReviewDto) {
    const row = await this.visibleRow(user, id);
    this.assertOpen(row);
    await this.assertNotOwnWork(user, row);
    return this.prisma.$transaction(async (tx) => {
      const changed = await tx.workQualityReview.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          status: 'PENDING',
          version: dto.expectedVersion,
        },
        data: {
          status: WorkQualityReviewStatus.WAIVED,
          waivedReason: dto.reason,
          reviewerUserId: user.userId,
          reviewedAt: new Date(),
          version: { increment: 1 },
        },
      });
      if (changed.count !== 1) this.closedOrChanged();
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.REVIEW_WAIVED,
          entityType: 'WorkQualityReview',
          entityId: id,
          beforeSnapshot: { status: row.status },
          afterSnapshot: { status: 'WAIVED', reason: dto.reason },
        },
        tx,
      );
      const after = await tx.workQualityReview.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: REVIEW_SELECT,
      });
      return (await this.present(user, [after]))[0];
    });
  }

  // ============================================================== metrics

  /**
   * Quality over the samples of work finished in the period (a cohort, so a sample
   * reviewed later is still the same sample). Every rate is a share of reviewed samples; with none it
   * is Unavailable and says why. Only reviews the caller may see are counted.
   */
  async metrics(user: AuthenticatedUser, q: QualityMetricsDto) {
    const { from, to } = this.period(q.from, q.to);
    const access = await this.accessWhere(user);
    const rows = await this.prisma.workQualityReview.findMany({
      where: {
        AND: [
          { tenantId: user.tenantId },
          // The period is the period of the WORK judged: when it finished, or, for an
          // item that has not finished, when it was sampled.
          {
            OR: [
              { workItem: { completedAt: { gte: from, lte: to } } },
              {
                workItem: { completedAt: null },
                createdAt: { gte: from, lte: to },
              },
            ],
          },
          access,
          ...(q.planId ? [{ planId: q.planId }] : []),
        ],
      },
      select: {
        status: true,
        outcome: true,
        planId: true,
        defectCategoryKey: true,
        rubricVersion: { select: { rubricId: true } },
        workItem: { select: { workTypeKey: true, teamId: true } },
      },
      take: METRIC_ROW_CAP + 1,
    });
    if (rows.length > METRIC_ROW_CAP) {
      problem(
        'WORK_QUALITY_RANGE_TOO_LARGE',
        'That period holds too many samples. Choose a shorter period.',
      );
    }
    const facts = (r: (typeof rows)[number]): ReviewFact => ({
      status: r.status,
      outcome: r.outcome,
    });
    const overall = figures(tally(rows.map(facts)));

    const keyOf = (r: (typeof rows)[number]): string | null => {
      switch (q.groupBy) {
        case 'plan':
          return r.planId ?? 'adhoc';
        case 'rubric':
          return r.rubricVersion.rubricId;
        case 'workType':
          return r.workItem.workTypeKey ?? 'none';
        case 'team':
          return r.workItem.teamId ?? 'none';
        default:
          return null;
      }
    };
    const labels = await this.groupLabels(
      user.tenantId,
      q.groupBy,
      rows.map(keyOf),
    );
    const buckets = new Map<string, typeof rows>();
    if (q.groupBy) {
      for (const r of rows) {
        const k = keyOf(r) as string;
        buckets.set(k, [...(buckets.get(k) ?? []), r]);
      }
    }
    const groups = [...buckets.entries()]
      .map(([key, list]) => ({
        key,
        label:
          labels.get(key) ??
          (key === 'none' ? 'None' : key === 'adhoc' ? 'Ad hoc' : key),
        ...figures(tally(list.map(facts))),
      }))
      .sort((a, b) => a.label.localeCompare(b.label));

    const reviewed = rows.filter((r) => r.status === 'REVIEWED' && r.outcome);
    const byCategory = new Map<string, number>();
    for (const r of reviewed) {
      if (r.outcome === 'ACCEPTED') continue;
      const k = r.defectCategoryKey ?? 'uncategorised';
      byCategory.set(k, (byCategory.get(k) ?? 0) + 1);
    }
    const categories = byCategory.size
      ? await this.prisma.workQualityDefectCategory.findMany({
          where: {
            tenantId: user.tenantId,
            key: { in: [...byCategory.keys()] },
          },
          select: { key: true, name: true },
        })
      : [];
    const categoryName = new Map(categories.map((c) => [c.key, c.name]));
    const defectCategories = [...byCategory.entries()]
      .map(([key, count]) => ({
        key,
        name:
          categoryName.get(key) ??
          (key === 'uncategorised' ? 'Uncategorised' : key),
        count,
        share: rate(count, overall.reviewed, overall.sampled),
      }))
      .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));

    return {
      period: { from: from.toISOString(), to: to.toISOString() },
      basis: 'REVIEWED_SAMPLES' as const,
      overall,
      groupBy: q.groupBy ?? null,
      groups,
      defectCategories,
    };
  }

  private async groupLabels(
    tenantId: string,
    groupBy: QualityMetricsDto['groupBy'],
    keys: Array<string | null>,
  ) {
    const ids = [
      ...new Set(
        keys.filter((k): k is string => !!k && k !== 'none' && k !== 'adhoc'),
      ),
    ];
    const labels = new Map<string, string>();
    if (!ids.length) return labels;
    if (groupBy === 'plan') {
      const rows = await this.prisma.workQualitySamplingPlan.findMany({
        where: { tenantId, id: { in: ids } },
        select: { id: true, name: true },
      });
      rows.forEach((r) => labels.set(r.id, r.name));
    } else if (groupBy === 'rubric') {
      const rows = await this.prisma.workQualityRubric.findMany({
        where: { tenantId, id: { in: ids } },
        select: { id: true, name: true },
      });
      rows.forEach((r) => labels.set(r.id, r.name));
    } else if (groupBy === 'team') {
      const rows = await this.prisma.team.findMany({
        where: { tenantId, id: { in: ids } },
        select: { id: true, name: true },
      });
      rows.forEach((r) => labels.set(r.id, r.name));
    } else if (groupBy === 'workType') {
      ids.forEach((k) => labels.set(k, k));
    }
    return labels;
  }

  // ============================================================== helpers

  private period(fromRaw: string, toRaw: string) {
    const from = new Date(fromRaw);
    const to = new Date(toRaw);
    if (!(to > from)) {
      problem(
        'WORK_QUALITY_PERIOD_INVALID',
        'The period must end after it starts.',
      );
    }
    if (to.getTime() - from.getTime() > MAX_PERIOD_DAYS * 86_400_000) {
      problem(
        'WORK_QUALITY_PERIOD_INVALID',
        `A period covers at most ${MAX_PERIOD_DAYS} days.`,
      );
    }
    return { from, to };
  }

  private assertDefinition(definition: unknown) {
    const problems = validateRubricDefinition(definition);
    if (problems.length)
      problem('WORK_QUALITY_DEFINITION_INVALID', problems.join(' '));
  }

  private assertOpen(row: { status: WorkQualityReviewStatus }) {
    if (row.status !== 'PENDING') {
      conflict(
        'WORK_QUALITY_REVIEW_CLOSED',
        'This sample has already been closed.',
      );
    }
  }

  private closedOrChanged(): never {
    conflict(
      'WORK_QUALITY_REVIEW_CHANGED',
      'This sample was changed by someone else. Reload and try again.',
    );
  }

  /** The reviewer may not judge work they did, own, or contributed to. */
  private async assertNotOwnWork(user: AuthenticatedUser, row: ReviewRow) {
    const item = await this.prisma.workItem.findFirst({
      where: { id: row.workItemId, tenantId: user.tenantId },
      select: {
        ownerEmployeeId: true,
        createdById: true,
        contributors: { select: { employeeId: true } },
      },
    });
    const employeeIds = [
      ...new Set(
        [
          item?.ownerEmployeeId,
          row.subjectEmployeeId,
          ...(item?.contributors.map((c) => c.employeeId) ?? []),
        ].filter((x): x is string => !!x),
      ),
    ];
    const involved = employeeIds.length
      ? await this.prisma.employee.count({
          where: {
            tenantId: user.tenantId,
            id: { in: employeeIds },
            userId: user.userId,
          },
        })
      : 0;
    if (involved > 0) {
      throw new ForbiddenException({
        code: 'WORK_QUALITY_SELF_REVIEW',
        message: 'You cannot review work you own or contributed to.',
      });
    }
  }

  private async assertRubric(tenantId: string, rubricId: string) {
    const rubric = await this.prisma.workQualityRubric.findFirst({
      where: { id: rubricId, tenantId },
      select: { isActive: true },
    });
    if (!rubric) problem('WORK_QUALITY_RUBRIC_INVALID', 'Rubric not found.');
    if (!rubric.isActive) {
      problem('WORK_QUALITY_RUBRIC_INVALID', 'That rubric is inactive.');
    }
  }

  private async assertPlanScope(
    tenantId: string,
    dto: { teamId?: string; queueId?: string },
  ) {
    if (dto.teamId) {
      const team = await this.prisma.team.findFirst({
        where: { id: dto.teamId, tenantId },
        select: { id: true },
      });
      if (!team) problem('WORK_QUALITY_PLAN_SCOPE_INVALID', 'Team not found.');
    }
    if (dto.queueId) {
      const queue = await this.prisma.workQueue.findFirst({
        where: { id: dto.queueId, tenantId },
        select: { id: true },
      });
      if (!queue)
        problem('WORK_QUALITY_PLAN_SCOPE_INVALID', 'Queue not found.');
    }
  }

  /** Row-locks the rubric within the tenant; concurrent publishes and drafts queue here. */
  private async lockRubric(
    tx: Prisma.TransactionClient,
    tenantId: string,
    rubricId: string,
  ) {
    const rows = await tx.$queryRaw<{ id: string; isActive: boolean }[]>`
      SELECT "id", "isActive" FROM "WorkQualityRubric"
       WHERE "id" = ${rubricId} AND "tenantId" = ${tenantId}
       FOR UPDATE`;
    if (!rows.length) throw new NotFoundException('Rubric was not found.');
    return rows[0];
  }

  private async findVersion(
    tx: Prisma.TransactionClient,
    tenantId: string,
    rubricId: string,
    versionId: string,
  ) {
    const version = await tx.workQualityRubricVersion.findFirst({
      where: { id: versionId, rubricId, tenantId },
      select: { id: true, version: true, status: true, definition: true },
    });
    if (!version) throw new NotFoundException('Rubric version was not found.');
    return version;
  }
}
