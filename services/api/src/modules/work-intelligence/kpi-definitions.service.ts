import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, SecurityAccessLevel, SecurityPrivilege } from '@prisma/client';
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import { TENANT_FEATURE_KEYS } from '../../common/constants/tenant-features';
import {
  evaluateExpression,
  type EvaluationResult,
  type ExprNode,
  type ExpressionProblem,
  type InputValue,
} from '../../common/expression';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { resolveEffectiveAccessLevel } from '../../common/security/rbac-query-scope';
import { TenantEntitlementService } from '../../common/security/tenant-entitlement.service';
import { AuditService } from '../audit/audit.service';
import type {
  CheckFormulaDto,
  CreateKpiDto,
  KpiVersionFieldsDto,
  ListKpiDto,
  PreviewKpiDto,
  UpdateKpiDto,
} from './dto/kpi.dto';
import { KPI_METRICS, metricCatalogue } from './kpi-metric-catalogue';
import { copySourceBinding } from './kpi-source-binding-copy';
import { expectedUnit } from './kpi-source-registry';
import {
  analyseFormula,
  normaliseKpiKey,
  shapeProblems,
  type FieldProblem,
  type FormulaAnalysis,
  type VersionDraft,
} from './kpi-rules';

/*
 * DP-MASTER WP-31.S1. KPI definitions and their immutable versions. A definition is the name and
 * the sensitivity; everything that can change over time (formula, unit, aggregation, direction,
 * frequency, effective dates, sample size) lives on a version. A DRAFT may be edited; PUBLISHED
 * is final and is only ever retired by a later publication, so a past period stays explainable.
 *
 * Visibility follows the caller: managers see drafts, everyone else sees published, non-archived
 * definitions only, and FINANCIAL definitions need the project-costs privilege and the
 * work-intelligence entitlement. Preview evaluates caller-supplied sample inputs only; it reads
 * no tenant data, so it cannot widen anyone's row-level reach.
 */
const AUDIT = {
  CREATED: 'KPI_DEFINITION_CREATED',
  UPDATED: 'KPI_DEFINITION_UPDATED',
  DRAFT_STARTED: 'KPI_DRAFT_STARTED',
  DRAFT_SAVED: 'KPI_DRAFT_SAVED',
  DRAFT_DISCARDED: 'KPI_DRAFT_DISCARDED',
  PUBLISHED: 'KPI_VERSION_PUBLISHED',
  ARCHIVED: 'KPI_DEFINITION_ARCHIVED',
  RESTORED: 'KPI_DEFINITION_RESTORED',
} as const;

export const canManageKpi = (user: AuthenticatedUser) =>
  user.permissionKeys.includes('kpi.manage');

const VERSION_SELECT = {
  id: true,
  version: true,
  status: true,
  sourceKind: true,
  sourceBinding: {
    select: { id: true, sourceKey: true, contextNormalization: true },
  },
  expression: true,
  ast: true,
  metricKeys: true,
  unit: true,
  aggregation: true,
  direction: true,
  frequency: true,
  effectiveFrom: true,
  effectiveTo: true,
  minSampleSize: true,
  evidenceNote: true,
  publishedAt: true,
  retiredAt: true,
} satisfies Prisma.KpiDefinitionVersionSelect;
type VersionRow = Prisma.KpiDefinitionVersionGetPayload<{
  select: typeof VERSION_SELECT;
}>;

const DEFINITION_SELECT = {
  id: true,
  key: true,
  name: true,
  description: true,
  sensitivity: true,
  isArchived: true,
  versions: { select: VERSION_SELECT, orderBy: { version: 'desc' } },
} satisfies Prisma.KpiDefinitionSelect;
type DefinitionRow = Prisma.KpiDefinitionGetPayload<{
  select: typeof DEFINITION_SELECT;
}>;

type Client = PrismaService | Prisma.TransactionClient;
type Draft = VersionDraft & { evidenceNote: string | null };

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const toDate = (s: string | null | undefined) =>
  s ? new Date(`${s}T00:00:00.000Z`) : null;

function presentVersion(v: VersionRow) {
  return {
    id: v.id,
    version: v.version,
    status: v.status,
    sourceKind: v.sourceKind,
    expression: v.expression,
    formulaValid: v.sourceKind !== 'METRIC_FORMULA' || v.ast !== null,
    metricKeys: v.metricKeys,
    unit: v.unit,
    aggregation: v.aggregation,
    direction: v.direction,
    frequency: v.frequency,
    effectiveFrom: day(v.effectiveFrom),
    effectiveTo: day(v.effectiveTo),
    minSampleSize: v.minSampleSize,
    evidenceNote: v.evidenceNote,
    publishedAt: v.publishedAt?.toISOString() ?? null,
    retiredAt: v.retiredAt?.toISOString() ?? null,
  };
}

function presentDefinition(row: DefinitionRow, versions: VersionRow[]) {
  const published = versions.find((v) => v.status === 'PUBLISHED');
  const draft = versions.find((v) => v.status === 'DRAFT');
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    description: row.description,
    sensitivity: row.sensitivity,
    isArchived: row.isArchived,
    publishedVersion: published?.version ?? null,
    hasDraft: Boolean(draft),
    current: presentVersion(published ?? draft ?? versions[0]),
  };
}

const withPosition = (p: ExpressionProblem) =>
  `${p.message} (at character ${p.position + 1})`;

function invalid(
  code: string,
  message: string,
  fieldErrors: FieldProblem[],
): never {
  throw new BadRequestException({ code, message, fieldErrors });
}

const immutable = () =>
  new ConflictException({
    code: 'KPI_VERSION_IMMUTABLE',
    message: 'A published version is never changed; start a new draft instead.',
  });

const draftExists = () =>
  new ConflictException({
    code: 'KPI_DRAFT_EXISTS',
    message: 'Finish or discard the open draft first.',
  });

@Injectable()
export class KpiDefinitionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly entitlements: TenantEntitlementService,
  ) {}

  costLevel(user: AuthenticatedUser, privilege: SecurityPrivilege) {
    return resolveEffectiveAccessLevel(
      user,
      ENTITY_KEYS.PROJECT_COSTS,
      privilege,
    );
  }

  /** Whether this caller may be SHOWN financial definitions. */
  async mayShowFinancial(user: AuthenticatedUser) {
    return (
      this.costLevel(user, SecurityPrivilege.READ) !==
        SecurityAccessLevel.NONE &&
      (await this.entitlements.isOffered(user.tenantId, [
        TENANT_FEATURE_KEYS.WORK_INTELLIGENCE,
      ]))
    );
  }

  /** Authoring a financial measure: the project-costs privilege and the entitlement. */
  async assertMayManageFinancial(user: AuthenticatedUser) {
    if (
      this.costLevel(user, SecurityPrivilege.MANAGE) ===
      SecurityAccessLevel.NONE
    ) {
      throw new ForbiddenException({
        code: 'KPI_FINANCIAL_FORBIDDEN',
        message:
          'Financial measures are managed by someone who manages project costs.',
      });
    }
    await this.entitlements.assertEntitled(
      user.tenantId,
      [TENANT_FEATURE_KEYS.WORK_INTELLIGENCE],
      'kpi-financial',
    );
  }

  /** The catalogue this caller may write formulas against. */
  private async catalogueFor(user: AuthenticatedUser) {
    return metricCatalogue({
      includeFinancial: await this.mayShowFinancial(user),
    });
  }

  async metrics(user: AuthenticatedUser) {
    const financial = await this.mayShowFinancial(user);
    return {
      metrics: [...KPI_METRICS.values()]
        .filter((m) => financial || !m.financial)
        .map((m) => ({
          key: m.key,
          label: m.label,
          description: m.description,
          unit: m.unit,
          financial: m.financial,
        })),
    };
  }

  async list(user: AuthenticatedUser, query: ListKpiDto) {
    const manage = canManageKpi(user);
    const financial = await this.mayShowFinancial(user);
    const rows = await this.prisma.kpiDefinition.findMany({
      where: {
        tenantId: user.tenantId,
        ...(manage && query.includeArchived ? {} : { isArchived: false }),
        ...(manage ? {} : { versions: { some: { status: 'PUBLISHED' } } }),
      },
      select: DEFINITION_SELECT,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: 500,
    });
    const visible = rows.filter(
      (r) => r.sensitivity === 'STANDARD' || financial,
    );
    return {
      kpis: visible.map((r) =>
        presentDefinition(
          r,
          manage
            ? r.versions
            : r.versions.filter((v) => v.status === 'PUBLISHED'),
        ),
      ),
      hiddenFinancial: manage ? rows.length - visible.length : 0,
      canManage: manage,
    };
  }

  private async load(
    user: AuthenticatedUser,
    id: string,
    client: Client = this.prisma,
  ) {
    const row = await client.kpiDefinition.findFirst({
      where: { id, tenantId: user.tenantId },
      select: DEFINITION_SELECT,
    });
    if (!row) throw new NotFoundException('Not found.');
    if (
      row.sensitivity === 'FINANCIAL' &&
      !(await this.mayShowFinancial(user))
    ) {
      throw new NotFoundException('Not found.');
    }
    if (
      !canManageKpi(user) &&
      (row.isArchived || !row.versions.some((v) => v.status === 'PUBLISHED'))
    ) {
      throw new NotFoundException('Not found.');
    }
    return row;
  }

  async get(user: AuthenticatedUser, id: string) {
    const row = await this.load(user, id);
    const manage = canManageKpi(user);
    const versions = manage
      ? row.versions
      : row.versions.filter((v) => v.status !== 'DRAFT');
    return {
      kpi: presentDefinition(row, versions),
      versions: versions.map(presentVersion),
      canManage: manage,
    };
  }

  /** What a draft is: a request's version fields laid over a base. */
  private draftFrom(base: Partial<Draft>, dto: KpiVersionFieldsDto): Draft {
    return {
      sourceKind: dto.sourceKind ?? base.sourceKind ?? 'METRIC_FORMULA',
      expression:
        dto.expression !== undefined
          ? dto.expression.trim() || null
          : (base.expression ?? null),
      unit: dto.unit ?? base.unit ?? 'NUMBER',
      aggregation: dto.aggregation ?? base.aggregation ?? 'AVERAGE',
      direction: dto.direction ?? base.direction ?? 'NEUTRAL',
      frequency: dto.frequency ?? base.frequency ?? 'MONTHLY',
      effectiveFrom:
        dto.effectiveFrom !== undefined
          ? dto.effectiveFrom
          : (base.effectiveFrom ?? null),
      effectiveTo:
        dto.effectiveTo !== undefined
          ? dto.effectiveTo
          : (base.effectiveTo ?? null),
      minSampleSize:
        dto.minSampleSize !== undefined
          ? dto.minSampleSize
          : (base.minSampleSize ?? null),
      evidenceNote:
        dto.evidenceNote !== undefined
          ? dto.evidenceNote || null
          : (base.evidenceNote ?? null),
    };
  }

  private async analyse(
    user: AuthenticatedUser,
    draft: VersionDraft,
  ): Promise<FormulaAnalysis | null> {
    if (draft.sourceKind !== 'METRIC_FORMULA' || !draft.expression) return null;
    return analyseFormula(
      draft.expression,
      await this.catalogueFor(user),
      draft.unit,
    );
  }

  private storedFields(draft: Draft, analysis: FormulaAnalysis | null) {
    return {
      sourceKind: draft.sourceKind,
      expression: draft.expression,
      ast:
        analysis && analysis.ok
          ? (analysis.ast as unknown as Prisma.InputJsonValue)
          : Prisma.DbNull,
      metricKeys: analysis && analysis.ok ? analysis.metrics : [],
      unit: draft.unit,
      aggregation: draft.aggregation,
      direction: draft.direction,
      frequency: draft.frequency,
      effectiveFrom: toDate(draft.effectiveFrom),
      effectiveTo: toDate(draft.effectiveTo),
      minSampleSize: draft.minSampleSize,
      evidenceNote: draft.evidenceNote,
    };
  }

  private hints(
    analysis: FormulaAnalysis | null,
    draft: VersionDraft,
  ): FieldProblem[] {
    return [
      ...shapeProblems(draft),
      ...(analysis && !analysis.ok
        ? analysis.problems.map((p) => ({
            field: 'expression',
            message: withPosition(p),
          }))
        : []),
    ];
  }

  async create(user: AuthenticatedUser, dto: CreateKpiDto) {
    const key = normaliseKpiKey(dto.name);
    if (!key) {
      invalid('KPI_DEFINITION_INVALID', 'Give it a name.', [
        { field: 'name', message: 'Give it a name.' },
      ]);
    }
    const draft = this.draftFrom({}, dto);
    const analysis = await this.analyse(user, draft);
    const sensitivity =
      dto.sensitivity === 'FINANCIAL' || (analysis?.ok && analysis.financial)
        ? 'FINANCIAL'
        : 'STANDARD';
    if (sensitivity === 'FINANCIAL') await this.assertMayManageFinancial(user);
    const problems = this.hints(analysis, draft);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const created = await tx.kpiDefinition.create({
          data: {
            tenantId: user.tenantId,
            key,
            name: dto.name,
            description: dto.description ?? null,
            sensitivity,
            createdById: user.userId,
            updatedById: user.userId,
          },
          select: { id: true },
        });
        await tx.kpiDefinitionVersion.create({
          data: {
            tenantId: user.tenantId,
            definitionId: created.id,
            version: 1,
            status: 'DRAFT',
            ...this.storedFields(draft, analysis),
            createdById: user.userId,
            updatedById: user.userId,
          },
        });
        const row = await this.load(user, created.id, tx);
        const view = presentDefinition(row, row.versions);
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.CREATED,
            entityType: 'KpiDefinition',
            entityId: created.id,
            beforeSnapshot: null,
            afterSnapshot: view,
          },
          tx,
        );
        return {
          kpi: view,
          versions: row.versions.map(presentVersion),
          problems,
        };
      });
    } catch (error) {
      this.rethrowDuplicate(error);
      throw error;
    }
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateKpiDto) {
    const before = await this.load(user, id);
    this.assertOpen(before);
    if (before.sensitivity === 'FINANCIAL') {
      await this.assertMayManageFinancial(user);
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const written = await tx.kpiDefinition.updateMany({
          where: { id, tenantId: user.tenantId },
          data: {
            ...(dto.name !== undefined ? { name: dto.name } : {}),
            ...(dto.description !== undefined
              ? { description: dto.description }
              : {}),
            updatedById: user.userId,
          },
        });
        if (written.count !== 1) throw new NotFoundException('Not found.');
        const after = await this.load(user, id, tx);
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.UPDATED,
            entityType: 'KpiDefinition',
            entityId: id,
            beforeSnapshot: presentDefinition(before, before.versions),
            afterSnapshot: presentDefinition(after, after.versions),
          },
          tx,
        );
        return { kpi: presentDefinition(after, after.versions) };
      });
    } catch (error) {
      this.rethrowDuplicate(error);
      throw error;
    }
  }

  /** Start a draft from the latest version. One open draft per definition. */
  async startDraft(user: AuthenticatedUser, id: string) {
    const row = await this.load(user, id);
    this.assertOpen(row);
    if (row.sensitivity === 'FINANCIAL') {
      await this.assertMayManageFinancial(user);
    }
    if (row.versions.some((v) => v.status === 'DRAFT')) throw draftExists();
    const latest = row.versions[0];
    try {
      return await this.prisma.$transaction(async (tx) => {
        const started = await tx.kpiDefinitionVersion.create({
          select: { id: true },
          data: {
            tenantId: user.tenantId,
            definitionId: id,
            version: latest.version + 1,
            status: 'DRAFT',
            sourceKind: latest.sourceKind,
            expression: latest.expression,
            ast: latest.ast ?? Prisma.DbNull,
            metricKeys: latest.metricKeys,
            unit: latest.unit,
            aggregation: latest.aggregation,
            direction: latest.direction,
            frequency: latest.frequency,
            effectiveFrom: latest.effectiveFrom,
            effectiveTo: latest.effectiveTo,
            minSampleSize: latest.minSampleSize,
            evidenceNote: latest.evidenceNote,
            createdById: user.userId,
            updatedById: user.userId,
          },
        });
        // How the version is measured travels with it (WP-31.S3).
        await copySourceBinding(
          tx,
          user.tenantId,
          latest.id,
          started.id,
          user.userId,
        );
        const after = await this.load(user, id, tx);
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.DRAFT_STARTED,
            entityType: 'KpiDefinition',
            entityId: id,
            beforeSnapshot: null,
            afterSnapshot: { version: latest.version + 1 },
          },
          tx,
        );
        return {
          kpi: presentDefinition(after, after.versions),
          versions: after.versions.map(presentVersion),
        };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw draftExists();
      }
      throw error;
    }
  }

  async saveDraft(
    user: AuthenticatedUser,
    id: string,
    dto: KpiVersionFieldsDto,
  ) {
    const row = await this.load(user, id);
    this.assertOpen(row);
    if (row.sensitivity === 'FINANCIAL') {
      await this.assertMayManageFinancial(user);
    }
    const open = row.versions.find((v) => v.status === 'DRAFT');
    if (!open) throw immutable();
    const draft = this.draftFrom(
      {
        ...open,
        effectiveFrom: day(open.effectiveFrom),
        effectiveTo: day(open.effectiveTo),
      },
      dto,
    );
    const analysis = await this.analyse(user, draft);
    return this.prisma.$transaction(async (tx) => {
      // Only a DRAFT row is ever written; a published version has no write path at all.
      const written = await tx.kpiDefinitionVersion.updateMany({
        where: {
          id: open.id,
          tenantId: user.tenantId,
          definitionId: id,
          status: 'DRAFT',
        },
        data: {
          ...this.storedFields(draft, analysis),
          updatedById: user.userId,
        },
      });
      if (written.count !== 1) throw immutable();
      const after = await this.load(user, id, tx);
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.DRAFT_SAVED,
          entityType: 'KpiDefinition',
          entityId: id,
          beforeSnapshot: presentVersion(open),
          afterSnapshot: presentVersion(
            after.versions.find((v) => v.id === open.id) as VersionRow,
          ),
        },
        tx,
      );
      return {
        kpi: presentDefinition(after, after.versions),
        versions: after.versions.map(presentVersion),
        problems: this.hints(analysis, draft),
      };
    });
  }

  async discardDraft(user: AuthenticatedUser, id: string) {
    const row = await this.load(user, id);
    if (row.sensitivity === 'FINANCIAL') {
      await this.assertMayManageFinancial(user);
    }
    const open = row.versions.find((v) => v.status === 'DRAFT');
    if (!open) {
      throw new ConflictException({
        code: 'KPI_STATE',
        message: 'There is no open draft.',
      });
    }
    if (row.versions.length === 1) {
      throw new ConflictException({
        code: 'KPI_STATE',
        message:
          'The first draft cannot be discarded; archive the KPI instead.',
      });
    }
    return this.prisma.$transaction(async (tx) => {
      const gone = await tx.kpiDefinitionVersion.deleteMany({
        where: {
          id: open.id,
          tenantId: user.tenantId,
          definitionId: id,
          status: 'DRAFT',
        },
      });
      if (gone.count !== 1) throw new NotFoundException('Not found.');
      const after = await this.load(user, id, tx);
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.DRAFT_DISCARDED,
          entityType: 'KpiDefinition',
          entityId: id,
          beforeSnapshot: presentVersion(open),
          afterSnapshot: null,
        },
        tx,
      );
      return {
        kpi: presentDefinition(after, after.versions),
        versions: after.versions.map(presentVersion),
      };
    });
  }

  /** Publishing is the gate: every rule is checked here and the version is final afterwards. */
  async publish(user: AuthenticatedUser, id: string) {
    const row = await this.load(user, id);
    this.assertOpen(row);
    const open = row.versions.find((v) => v.status === 'DRAFT');
    if (!open) {
      throw new ConflictException({
        code: 'KPI_STATE',
        message: 'There is no open draft to publish.',
      });
    }
    const draft: VersionDraft = {
      sourceKind: open.sourceKind,
      expression: open.expression,
      unit: open.unit,
      aggregation: open.aggregation,
      direction: open.direction,
      frequency: open.frequency,
      effectiveFrom: day(open.effectiveFrom),
      effectiveTo: day(open.effectiveTo),
      minSampleSize: open.minSampleSize,
    };
    // Publication re-reads the formula against the live catalogue; the stored tree is not trusted.
    const problems: FieldProblem[] = shapeProblems(draft);
    // A measure read from a source is not publishable until it says which one (WP-31.S3).
    if (draft.sourceKind === 'MEASUREMENT_SOURCE') {
      if (!open.sourceBinding) {
        problems.push({
          field: 'sourceKind',
          message: 'Choose the source this KPI is measured from.',
        });
      } else {
        const wanted = expectedUnit(
          open.sourceBinding.sourceKey,
          open.sourceBinding.contextNormalization,
        );
        if (wanted && wanted !== open.unit) {
          problems.push({
            field: 'unit',
            message: `This source is measured in ${wanted.toLowerCase()}; set the KPI's unit to match.`,
          });
        }
      }
    }
    let analysis: FormulaAnalysis | null = null;
    if (draft.sourceKind === 'METRIC_FORMULA' && draft.expression) {
      analysis = analyseFormula(
        draft.expression,
        metricCatalogue({ includeFinancial: true }),
        draft.unit,
      );
      if (!analysis.ok) {
        problems.push(
          ...analysis.problems.map((p) => ({
            field: 'expression',
            message: withPosition(p),
          })),
        );
      } else if (analysis.financial && row.sensitivity !== 'FINANCIAL') {
        problems.push({
          field: 'expression',
          message:
            'This formula uses a financial metric, so the KPI must be financial. Create it as a financial KPI.',
        });
      }
    }
    if (problems.length > 0) {
      invalid(
        analysis && !analysis.ok
          ? 'KPI_FORMULA_INVALID'
          : 'KPI_DEFINITION_INVALID',
        'The KPI cannot be published yet.',
        problems,
      );
    }
    if (row.sensitivity === 'FINANCIAL') {
      await this.assertMayManageFinancial(user);
    }
    const sound = analysis && analysis.ok ? analysis : null;
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const done = await tx.kpiDefinitionVersion.updateMany({
        where: {
          id: open.id,
          tenantId: user.tenantId,
          definitionId: id,
          status: 'DRAFT',
        },
        data: {
          status: 'PUBLISHED',
          publishedAt: now,
          publishedById: user.userId,
          updatedById: user.userId,
          ast: sound
            ? (sound.ast as unknown as Prisma.InputJsonValue)
            : Prisma.DbNull,
          metricKeys: sound ? sound.metrics : [],
        },
      });
      if (done.count !== 1) {
        throw new ConflictException({
          code: 'KPI_STATE',
          message: 'The draft was already published.',
        });
      }
      // The earlier publication is retired, not edited: only its status and retiredAt move.
      await tx.kpiDefinitionVersion.updateMany({
        where: {
          tenantId: user.tenantId,
          definitionId: id,
          status: 'PUBLISHED',
          id: { not: open.id },
        },
        data: { status: 'RETIRED', retiredAt: now },
      });
      const after = await this.load(user, id, tx);
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.PUBLISHED,
          entityType: 'KpiDefinition',
          entityId: id,
          beforeSnapshot: presentVersion(open),
          afterSnapshot: presentVersion(
            after.versions.find((v) => v.id === open.id) as VersionRow,
          ),
        },
        tx,
      );
      return {
        kpi: presentDefinition(after, after.versions),
        versions: after.versions.map(presentVersion),
      };
    });
  }

  archive(user: AuthenticatedUser, id: string) {
    return this.setArchived(user, id, true);
  }

  restore(user: AuthenticatedUser, id: string) {
    return this.setArchived(user, id, false);
  }

  private async setArchived(
    user: AuthenticatedUser,
    id: string,
    archived: boolean,
  ) {
    const before = await this.load(user, id);
    if (before.sensitivity === 'FINANCIAL') {
      await this.assertMayManageFinancial(user);
    }
    if (before.isArchived === archived) {
      throw new ConflictException({
        code: 'KPI_STATE',
        message: archived
          ? 'The KPI is already archived.'
          : 'The KPI is not archived.',
      });
    }
    return this.prisma.$transaction(async (tx) => {
      const written = await tx.kpiDefinition.updateMany({
        where: { id, tenantId: user.tenantId, isArchived: !archived },
        data: {
          isArchived: archived,
          archivedAt: archived ? new Date() : null,
          updatedById: user.userId,
        },
      });
      if (written.count !== 1) {
        throw new ConflictException({
          code: 'KPI_STATE',
          message: 'The KPI is already in that state.',
        });
      }
      const after = await this.load(user, id, tx);
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: archived ? AUDIT.ARCHIVED : AUDIT.RESTORED,
          entityType: 'KpiDefinition',
          entityId: id,
          beforeSnapshot: presentDefinition(before, before.versions),
          afterSnapshot: presentDefinition(after, after.versions),
        },
        tx,
      );
      return { kpi: presentDefinition(after, after.versions) };
    });
  }

  /** Check a formula without saving anything. */
  async check(user: AuthenticatedUser, dto: CheckFormulaDto) {
    const analysis = analyseFormula(
      dto.expression,
      await this.catalogueFor(user),
      dto.unit,
    );
    return analysis.ok
      ? {
          valid: true as const,
          metrics: analysis.metrics,
          financial: analysis.financial,
          produces: analysis.inferred,
          problems: [] as Array<{ message: string; position: number }>,
        }
      : {
          valid: false as const,
          metrics: [] as string[],
          financial: false,
          produces: null,
          problems: analysis.problems.map((p) => ({
            message: p.message,
            position: p.position,
          })),
        };
  }

  /**
   * Evaluate a version against sample values the caller supplies. It reads no tenant data, so
   * the result can never reach further than the caller's own reach; real values arrive with the
   * scorecard snapshots, which evaluate through this same engine inside the caller's scope.
   */
  async preview(user: AuthenticatedUser, id: string, dto: PreviewKpiDto) {
    const row = await this.load(user, id);
    const version = dto.version
      ? row.versions.find((v) => v.version === dto.version)
      : (row.versions.find((v) => v.status === 'DRAFT') ??
        row.versions.find((v) => v.status === 'PUBLISHED'));
    if (!version) throw new NotFoundException('Not found.');
    if (version.sourceKind !== 'METRIC_FORMULA' || !version.ast) {
      invalid('KPI_FORMULA_INVALID', 'There is no valid formula to evaluate.', [
        { field: 'expression', message: 'Fix the formula first.' },
      ]);
    }
    const catalogue = await this.catalogueFor(user);
    const entries = Object.entries(dto.inputs ?? {});
    if (entries.length > 100) {
      invalid('KPI_DEFINITION_INVALID', 'Too many sample values.', [
        { field: 'inputs', message: 'Use at most 100 sample values.' },
      ]);
    }
    const inputs = new Map<string, InputValue>();
    const problems: FieldProblem[] = [];
    for (const [key, value] of entries) {
      if (!catalogue.has(key)) {
        problems.push({
          field: `inputs.${key}`,
          message: 'Not an available metric.',
        });
      } else if (
        value !== null &&
        typeof value !== 'string' &&
        typeof value !== 'number'
      ) {
        problems.push({
          field: `inputs.${key}`,
          message: 'Use a number, or null.',
        });
      } else {
        inputs.set(key, value);
      }
    }
    if (problems.length) {
      invalid('KPI_DEFINITION_INVALID', 'Fix the sample values.', problems);
    }
    const result: EvaluationResult = evaluateExpression(
      version.ast as unknown as ExprNode,
      inputs,
    );
    return {
      version: version.version,
      status: version.status,
      unit: version.unit,
      result,
    };
  }

  private assertOpen(row: { isArchived: boolean }) {
    if (row.isArchived) {
      throw new ConflictException({
        code: 'KPI_STATE',
        message: 'The KPI is archived. Restore it first.',
      });
    }
  }

  private rethrowDuplicate(error: unknown) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw new ConflictException({
        code: 'KPI_KEY_TAKEN',
        message: 'A KPI with that name already exists.',
        fieldErrors: [{ field: 'name', message: 'Already exists.' }],
      });
    }
  }
}
