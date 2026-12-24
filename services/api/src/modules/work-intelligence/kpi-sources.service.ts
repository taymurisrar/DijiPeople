import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, SecurityPrivilege } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { employeeScopeWhere } from '../../common/security/employee-scope';
import { AuditService } from '../audit/audit.service';
import type {
  ListSourceBindingsDto,
  MeasureQueryDto,
  SaveSourceBindingDto,
} from './dto/kpi-sources.dto';
import { KpiDefinitionsService } from './kpi-definitions.service';
import {
  decide,
  metDueDate,
  NOT_AVAILABLE_TEXT,
  overlapDays,
  percentOf,
  perCapacityHour,
  weightedCompleted,
  type ComplexityApplied,
  type NotAvailableReason,
} from './kpi-measurement-math';
import {
  bindingProblems,
  DENIED_SOURCE_PREFIXES,
  expectedUnit,
  getSource,
  KPI_SOURCES,
  PROTECTED_ATTRIBUTE_TERMS,
  type BindingDraft,
  type KpiSource,
} from './kpi-source-registry';
import { isRealDay, fromDateColumn } from './training-dates';
import { shiftLabel, zonedMidnight } from './work-zone';
import { WorkUtilizationService } from './work-utilization.service';
import { WorkZoneService } from './work-zone.service';

/*
 * DP-MASTER WP-31.S3. How a KPI version is measured, and the measurement itself.
 *
 * A binding names one approved source from the code registry (never free text), the evidence
 * that may count, the fewest observations before a value is shown, and any explicit
 * normalization. It is written only while the version is a DRAFT, copied onto the next draft
 * and never touched once published, so a published version stays explainable.
 *
 * A measurement is evidence, not a verdict. It is either AVAILABLE with a value, or NOT_AVAILABLE
 * with a typed reason and no value; below the minimum sample it is withheld, never shown as zero.
 * It produces no score, no total and no ranking: it is an input for a human reviewer.
 *
 * Who sees what follows the assignment rules: kpi.assign reaches people inside the employee
 * write scope (anyone else answers as a missing record); everyone else sees only their own,
 * non-financial results.
 */
const AUDIT = {
  BOUND: 'KPI_SOURCE_BOUND',
  UNBOUND: 'KPI_SOURCE_UNBOUND',
} as const;

const MAX_PERIOD_DAYS = 93;

function invalid(
  code: string,
  message: string,
  fieldErrors: Array<{ field: string; message: string }>,
): never {
  throw new BadRequestException({ code, message, fieldErrors });
}

const canAssign = (user: AuthenticatedUser) =>
  user.permissionKeys.includes('kpi.assign');

function presentBinding(b: {
  id: string;
  definitionVersionId: string;
  sourceKey: string;
  evidenceRequirement: string;
  minSampleSize: number;
  complexityMode: string;
  complexityWeights: Prisma.JsonValue;
  contextNormalization: string;
}) {
  return {
    id: b.id,
    definitionVersionId: b.definitionVersionId,
    sourceKey: b.sourceKey,
    evidenceRequirement: b.evidenceRequirement,
    minSampleSize: b.minSampleSize,
    complexityMode: b.complexityMode,
    complexityWeights:
      (b.complexityWeights as Record<string, number> | null) ?? null,
    contextNormalization: b.contextNormalization,
  };
}

const BINDING_SELECT = {
  id: true,
  definitionVersionId: true,
  sourceKey: true,
  evidenceRequirement: true,
  minSampleSize: true,
  complexityMode: true,
  complexityWeights: true,
  contextNormalization: true,
} satisfies Prisma.KpiSourceBindingSelect;

type BindingRow = Prisma.KpiSourceBindingGetPayload<{
  select: typeof BINDING_SELECT;
}>;

type Evaluated = {
  sampleSize: number;
  value: number | null;
  valueGap: NotAvailableReason | null;
  evidence: Record<string, number>;
  complexity: ComplexityApplied | null;
  context: {
    mode: 'PER_CAPACITY_HOUR';
    capacityMinutes: number;
    capacityBasis: string;
  } | null;
};

@Injectable()
export class KpiSourcesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly definitions: KpiDefinitionsService,
    private readonly zones: WorkZoneService,
    private readonly utilization: WorkUtilizationService,
  ) {}

  /** The approved sources, and what is never selectable. */
  registry() {
    return {
      sources: KPI_SOURCES.map((s) => ({
        key: s.key,
        family: s.family,
        label: s.label,
        observation: s.observation,
        unit: s.unit,
        basis: s.basis,
        supportsComplexity: s.supportsComplexity,
        supportsContext: s.supportsContext,
      })),
      excluded: {
        privateTelemetry: [...DENIED_SOURCE_PREFIXES],
        protectedAttributes: [...PROTECTED_ATTRIBUTE_TERMS],
      },
    };
  }

  private async loadVersion(user: AuthenticatedUser, versionId: string) {
    const row = await this.prisma.kpiDefinitionVersion.findFirst({
      where: { id: versionId, tenantId: user.tenantId },
      select: {
        id: true,
        version: true,
        status: true,
        sourceKind: true,
        unit: true,
        definitionId: true,
        definition: {
          select: { id: true, key: true, sensitivity: true, isArchived: true },
        },
        sourceBinding: { select: BINDING_SELECT },
      },
    });
    if (!row) throw new NotFoundException('Not found.');
    if (
      row.definition.sensitivity === 'FINANCIAL' &&
      !(await this.definitions.mayShowFinancial(user))
    ) {
      throw new NotFoundException('Not found.');
    }
    return row;
  }

  async listBindings(user: AuthenticatedUser, query: ListSourceBindingsDto) {
    const definition = await this.prisma.kpiDefinition.findFirst({
      where: { id: query.definitionId, tenantId: user.tenantId },
      select: { id: true, sensitivity: true },
    });
    if (
      !definition ||
      (definition.sensitivity === 'FINANCIAL' &&
        !(await this.definitions.mayShowFinancial(user)))
    ) {
      throw new NotFoundException('Not found.');
    }
    const versions = await this.prisma.kpiDefinitionVersion.findMany({
      where: { tenantId: user.tenantId, definitionId: definition.id },
      select: {
        id: true,
        version: true,
        status: true,
        sourceKind: true,
        sourceBinding: { select: BINDING_SELECT },
      },
      orderBy: { version: 'desc' },
    });
    return {
      versions: versions.map((v) => ({
        versionId: v.id,
        version: v.version,
        status: v.status,
        sourceKind: v.sourceKind,
        binding: v.sourceBinding ? presentBinding(v.sourceBinding) : null,
      })),
    };
  }

  private draftFrom(dto: SaveSourceBindingDto): BindingDraft {
    return {
      sourceKey: dto.sourceKey,
      evidenceRequirement: dto.evidenceRequirement,
      minSampleSize: dto.minSampleSize,
      complexityMode: dto.complexityMode ?? 'NONE',
      complexityWeights: dto.complexityWeights ?? null,
      contextNormalization: dto.contextNormalization ?? 'NONE',
    };
  }

  async saveBinding(
    user: AuthenticatedUser,
    versionId: string,
    dto: SaveSourceBindingDto,
  ) {
    const version = await this.loadVersion(user, versionId);
    if (version.definition.isArchived) {
      throw new ConflictException({
        code: 'KPI_STATE',
        message: 'The KPI is archived. Restore it first.',
      });
    }
    if (version.status !== 'DRAFT') {
      throw new ConflictException({
        code: 'KPI_VERSION_IMMUTABLE',
        message:
          'Only a draft can change how it is measured; start a new draft.',
      });
    }
    const draft = this.draftFrom(dto);
    const problems = bindingProblems(draft);
    const wanted = expectedUnit(draft.sourceKey, draft.contextNormalization);
    if (wanted && version.unit !== wanted) {
      problems.push({
        field: 'unit',
        message: `This source is measured in ${wanted.toLowerCase()}; set the KPI's unit to match.`,
      });
    }
    if (version.sourceKind !== 'MEASUREMENT_SOURCE') {
      problems.push({
        field: 'sourceKind',
        message: 'Set the KPI to be measured from a source first.',
      });
    }
    if (version.definition.sensitivity === 'FINANCIAL') {
      problems.push({
        field: 'sourceKey',
        message: 'A financial measure is written as a formula, not bound here.',
      });
    }
    if (problems.length) {
      invalid(
        'KPI_SOURCE_INVALID',
        'The measurement source is not valid.',
        problems,
      );
    }
    const data = {
      sourceKey: draft.sourceKey,
      evidenceRequirement: draft.evidenceRequirement,
      minSampleSize: draft.minSampleSize,
      complexityMode: draft.complexityMode,
      complexityWeights:
        draft.complexityMode === 'NONE'
          ? Prisma.DbNull
          : (draft.complexityWeights as Prisma.InputJsonValue),
      contextNormalization: draft.contextNormalization,
      updatedById: user.userId,
    };
    return this.prisma.$transaction(async (tx) => {
      const saved = await tx.kpiSourceBinding.upsert({
        where: { definitionVersionId: version.id },
        create: {
          ...data,
          tenantId: user.tenantId,
          definitionVersionId: version.id,
          createdById: user.userId,
        },
        update: data,
        select: BINDING_SELECT,
      });
      // One minimum sample, not two: the version shows what the binding enforces.
      await tx.kpiDefinitionVersion.update({
        where: { id: version.id },
        data: { minSampleSize: draft.minSampleSize, updatedById: user.userId },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.BOUND,
          entityType: 'KpiSourceBinding',
          entityId: saved.id,
          beforeSnapshot: version.sourceBinding
            ? presentBinding(version.sourceBinding)
            : null,
          afterSnapshot: presentBinding(saved),
        },
        tx,
      );
      return { binding: presentBinding(saved) };
    });
  }

  async removeBinding(user: AuthenticatedUser, versionId: string) {
    const version = await this.loadVersion(user, versionId);
    if (version.status !== 'DRAFT') {
      throw new ConflictException({
        code: 'KPI_VERSION_IMMUTABLE',
        message:
          'Only a draft can change how it is measured; start a new draft.',
      });
    }
    if (!version.sourceBinding) return { removed: false };
    const before = presentBinding(version.sourceBinding);
    await this.prisma.$transaction(async (tx) => {
      await tx.kpiSourceBinding.deleteMany({
        where: { id: version.sourceBinding!.id, tenantId: user.tenantId },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.UNBOUND,
          entityType: 'KpiSourceBinding',
          entityId: before.id,
          beforeSnapshot: before,
          afterSnapshot: null,
        },
        tx,
      );
    });
    return { removed: true };
  }

  // ---- measurement -------------------------------------------------------------------------

  private async ownEmployee(user: AuthenticatedUser) {
    return this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, userId: user.userId, isDeleted: false },
      select: { id: true },
    });
  }

  async measure(user: AuthenticatedUser, query: MeasureQueryDto) {
    if (
      !isRealDay(query.from) ||
      !isRealDay(query.to) ||
      query.to < query.from
    ) {
      invalid('KPI_MEASUREMENT_INVALID', 'The period is not valid.', [
        {
          field: 'to',
          message: 'Use real dates, with the end after the start.',
        },
      ]);
    }
    const days =
      (Date.parse(`${query.to}T00:00:00Z`) -
        Date.parse(`${query.from}T00:00:00Z`)) /
        86_400_000 +
      1;
    if (days > MAX_PERIOD_DAYS) {
      invalid('KPI_MEASUREMENT_INVALID', 'The period is too long.', [
        { field: 'to', message: `Use at most ${MAX_PERIOD_DAYS} days.` },
      ]);
    }

    const assigner = canAssign(user);
    const own = await this.ownEmployee(user);
    const employeeId = query.employeeId ?? own?.id ?? null;
    if (!employeeId) return this.empty(query, null);
    let subject: { id: string; userId: string | null } | null;
    if (assigner) {
      const scope = employeeScopeWhere(user, SecurityPrivilege.WRITE);
      if (scope === null) throw new NotFoundException('Not found.');
      subject = await this.prisma.employee.findFirst({
        where: {
          AND: [
            { id: employeeId, tenantId: user.tenantId, isDeleted: false },
            scope,
          ],
        },
        select: { id: true, userId: true },
      });
    } else {
      // Anyone else reads only their own record; another person answers as missing.
      if (employeeId !== own?.id) throw new NotFoundException('Not found.');
      subject = await this.prisma.employee.findFirst({
        where: { id: employeeId, tenantId: user.tenantId, isDeleted: false },
        select: { id: true, userId: true },
      });
    }
    if (!subject) throw new NotFoundException('Not found.');

    const financialVisible =
      assigner && (await this.definitions.mayShowFinancial(user));
    const rows = await this.prisma.kpiAssignment.findMany({
      where: {
        tenantId: user.tenantId,
        employeeId: subject.id,
        cancelledAt: null,
        effectiveFrom: { lte: new Date(`${query.to}T00:00:00.000Z`) },
        OR: [
          { effectiveTo: null },
          { effectiveTo: { gte: new Date(`${query.from}T00:00:00.000Z`) } },
        ],
      },
      select: {
        id: true,
        effectiveFrom: true,
        effectiveTo: true,
        definition: {
          select: { id: true, key: true, name: true, sensitivity: true },
        },
        version: {
          select: {
            id: true,
            version: true,
            direction: true,
            sourceKind: true,
            sourceBinding: { select: BINDING_SELECT },
          },
        },
      },
      orderBy: [
        { effectiveFrom: 'asc' },
        { definition: { name: 'asc' } },
        { id: 'asc' },
      ],
      take: 100,
    });
    const visible = rows.filter(
      (r) => r.definition.sensitivity === 'STANDARD' || financialVisible,
    );
    const hiddenFinancial = rows.length - visible.length;

    const zone = await this.zones.tenantZone(user.tenantId);
    const measurements: Array<Record<string, unknown>> = [];
    for (const a of visible) {
      const window = overlapDays(
        { from: query.from, to: query.to },
        {
          from: fromDateColumn(a.effectiveFrom) as string,
          to: a.effectiveTo ? fromDateColumn(a.effectiveTo) : null,
        },
      );
      if (!window) continue;
      measurements.push(
        await this.measureOne(
          user.tenantId,
          subject,
          zone,
          window,
          {
            assignmentId: a.id,
            definitionId: a.definition.id,
            definitionKey: a.definition.key,
            name: a.definition.name,
            versionId: a.version.id,
            version: a.version.version,
            direction: a.version.direction,
          },
          a.version.sourceKind === 'MEASUREMENT_SOURCE'
            ? a.version.sourceBinding
            : null,
        ),
      );
    }
    return { ...this.empty(query, subject.id), measurements, hiddenFinancial };
  }

  private empty(query: MeasureQueryDto, employeeId: string | null) {
    return {
      employeeId,
      period: { from: query.from, to: query.to },
      measurements: [] as Array<Record<string, unknown>>,
      hiddenFinancial: 0,
    };
  }

  private async measureOne(
    tenantId: string,
    subject: { id: string; userId: string | null },
    zone: string,
    window: { from: string; to: string },
    head: Record<string, unknown>,
    binding: BindingRow | null,
  ) {
    const base = { ...head, window };
    const displayUnit = (source: KpiSource | null, perHour: boolean) =>
      source ? (perHour ? 'COUNT_PER_CAPACITY_HOUR' : source.unit) : null;
    const na = (
      reason: NotAvailableReason,
      source: KpiSource | null,
      extra: Record<string, unknown> = {},
    ) => ({
      ...base,
      source: source ? this.presentSource(source) : null,
      unit: displayUnit(
        source,
        binding?.contextNormalization === 'PER_CAPACITY_HOUR',
      ),
      status: 'NOT_AVAILABLE' as const,
      value: null,
      reason,
      reasonText: NOT_AVAILABLE_TEXT[reason],
      ...extra,
    });
    if (!binding) return na('NO_SOURCE_BINDING', null);
    const source = getSource(binding.sourceKey);
    if (!source) return na('SOURCE_RETIRED', null);

    const evaluated = await this.evaluate(
      tenantId,
      subject,
      zone,
      window,
      source,
      binding,
    );
    const outcome = decide({
      sampleSize: evaluated.sampleSize,
      minSampleSize: binding.minSampleSize,
      basis: source.basis,
      requirement: binding.evidenceRequirement,
      valueGap: evaluated.valueGap,
    });
    const shared = {
      sampleSize: evaluated.sampleSize,
      minSampleSize: binding.minSampleSize,
      evidenceRequirement: binding.evidenceRequirement,
      evidenceBasis: source.basis,
      evidence: evaluated.evidence,
      normalization: {
        complexity: evaluated.complexity,
        context: evaluated.context,
      },
    };
    if (outcome.status === 'NOT_AVAILABLE') {
      return na(outcome.reason, source, shared);
    }
    return {
      ...base,
      source: this.presentSource(source),
      unit: displayUnit(
        source,
        binding.contextNormalization === 'PER_CAPACITY_HOUR',
      ),
      status: 'AVAILABLE' as const,
      value: evaluated.value,
      reason: null,
      reasonText: null,
      ...shared,
    };
  }

  private presentSource(s: KpiSource) {
    return {
      key: s.key,
      label: s.label,
      family: s.family,
      unit: s.unit,
      observation: s.observation,
    };
  }

  private async evaluate(
    tenantId: string,
    subject: { id: string; userId: string | null },
    zone: string,
    window: { from: string; to: string },
    source: KpiSource,
    binding: BindingRow,
  ): Promise<Evaluated> {
    const from = new Date(zonedMidnight(window.from, zone));
    const to = new Date(zonedMidnight(shiftLabel(window.to, 1), zone));
    const none: Evaluated = {
      sampleSize: 0,
      value: null,
      valueGap: null,
      evidence: {},
      complexity: null,
      context: null,
    };
    switch (source.key) {
      case 'work.completed_items': {
        const groups = await this.prisma.workItem.groupBy({
          by: ['workTypeKey'],
          where: {
            tenantId,
            ownerEmployeeId: subject.id,
            status: 'DONE',
            completedAt: { gte: from, lt: to },
          },
          _count: { _all: true },
        });
        const weighted = weightedCompleted(
          groups.map((g) => ({
            workTypeKey: g.workTypeKey,
            count: g._count._all,
          })),
          binding.complexityMode,
          (binding.complexityWeights as Record<string, number> | null) ?? null,
        );
        let value: number | null = weighted.value;
        let valueGap: NotAvailableReason | null = null;
        let context: Evaluated['context'] = null;
        if (binding.contextNormalization === 'PER_CAPACITY_HOUR') {
          const f = await this.utilization.figuresFor(tenantId, subject.id, {
            from,
            to,
          });
          value = perCapacityHour(weighted.value, f.capacityMinutes);
          if (value === null) valueGap = 'NO_CAPACITY_BASIS';
          context = {
            mode: 'PER_CAPACITY_HOUR',
            capacityMinutes: f.capacityMinutes,
            capacityBasis: f.capacityBasis,
          };
        }
        return {
          ...none,
          sampleSize: weighted.sampleSize,
          value,
          valueGap,
          evidence: { completedItems: weighted.sampleSize },
          complexity: weighted.applied,
          context,
        };
      }
      case 'work.on_time_rate': {
        const items = await this.prisma.workItem.findMany({
          where: {
            tenantId,
            ownerEmployeeId: subject.id,
            status: 'DONE',
            completedAt: { gte: from, lt: to },
            dueAt: { not: null },
          },
          select: { completedAt: true, dueAt: true },
          take: 20_001,
        });
        if (items.length > 20_000) {
          return {
            ...none,
            valueGap: 'EVIDENCE_TRUNCATED',
            sampleSize: items.length,
          };
        }
        const met = items.filter(
          (i) => i.completedAt && i.dueAt && metDueDate(i.completedAt, i.dueAt),
        ).length;
        return {
          ...none,
          sampleSize: items.length,
          value: percentOf(met, items.length),
          evidence: { completedWithDueDate: items.length, onTime: met },
        };
      }
      case 'quality.accepted_rate':
      case 'quality.rework_rate':
      case 'quality.defect_rate': {
        const reviews = await this.prisma.workQualityReview.findMany({
          where: {
            tenantId,
            subjectEmployeeId: subject.id,
            status: 'REVIEWED',
            outcome: { not: null },
            reviewedAt: { gte: from, lt: to },
          },
          select: { outcome: true, reviewerUserId: true },
          take: 20_001,
        });
        if (reviews.length > 20_000) {
          return {
            ...none,
            valueGap: 'EVIDENCE_TRUNCATED',
            sampleSize: reviews.length,
          };
        }
        // A review by the person themselves is not independent evidence, so it never counts.
        const independent = reviews.filter(
          (r) => !subject.userId || r.reviewerUserId !== subject.userId,
        );
        const want =
          source.key === 'quality.accepted_rate'
            ? 'ACCEPTED'
            : source.key === 'quality.rework_rate'
              ? 'REWORK'
              : 'DEFECT';
        const hits = independent.filter((r) => r.outcome === want).length;
        return {
          ...none,
          sampleSize: independent.length,
          value: percentOf(hits, independent.length),
          evidence: {
            reviewedSamples: independent.length,
            excludedSelfReviewed: reviews.length - independent.length,
          },
        };
      }
      case 'utilization.recognised_minutes':
      case 'utilization.utilization_percent': {
        const f = await this.utilization.figuresFor(tenantId, subject.id, {
          from,
          to,
        });
        const percent = source.key === 'utilization.utilization_percent';
        return {
          ...none,
          sampleSize: f.recognisedEntries,
          value: percent ? f.utilizationPercent : f.recognisedMinutes,
          valueGap: f.truncated
            ? 'EVIDENCE_TRUNCATED'
            : percent && f.utilizationPercent === null
              ? 'NO_CAPACITY_BASIS'
              : null,
          evidence: {
            recognisedEntries: f.recognisedEntries,
            notRecognisedEntries: f.notRecognisedEntries,
            capacityMinutes: f.capacityMinutes,
          },
          context: null,
        };
      }
      default:
        // A registered source with no evaluator must fail loudly, never report "no evidence".
        throw new Error(`No evaluator for the KPI source ${source.key}.`);
    }
  }
}
