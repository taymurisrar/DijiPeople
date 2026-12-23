import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, SecurityPrivilege } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { employeeScopeWhere } from '../../common/security/employee-scope';
import { AuditService } from '../audit/audit.service';
import type {
  BulkScorecardDto,
  EndScorecardDto,
  ListKpiAssignmentsDto,
  SaveScorecardDto,
  ScorecardFieldsDto,
  SetEligibilityDto,
} from './dto/kpi-assignments.dto';
import {
  checkTargetBands,
  checkWeights,
  insideVersionWindow,
  isEligible,
  isRetroactive,
  planOverlap,
  SCORECARD_TOTAL_WEIGHT,
  type Direction,
  type ExistingWindow,
} from './kpi-assignment-rules';
import { KpiDefinitionsService } from './kpi-definitions.service';
import { fromDateColumn, isRealDay, toDateColumn } from './training-dates';
import { zoneDayKey } from './work-zone';
import { WorkZoneService } from './work-zone.service';

/*
 * DP-MASTER WP-31.S2. KPI assignment. An employee's scorecard is the set of KPIs they carry for a
 * dated window; each row pins the PUBLISHED version that was current when it was made and is
 * never edited afterwards. Changing a scorecard starts a new window and ends the old one the day
 * before, so a period already lived is never rewritten, and a window may not start in the past.
 *
 * Who sees what:
 *  - kpi.assign reaches the employees inside the caller's employee write scope; anyone outside
 *    it answers as a missing record, or is only counted when a bulk save or a listing has to
 *    say how many people were out of reach;
 *  - everyone else with kpi.read sees only their own, non-financial, live assignments;
 *  - FINANCIAL KPIs need the project-costs privilege to be shown or assigned, so a targeted
 *    value is never read by someone who could not read the definition.
 * An employee has at most one scorecard window at any day, so the weights in force always total
 * the configured 100 and no KPI can overlap itself.
 */
const AUDIT = {
  SAVED: 'KPI_SCORECARD_SAVED',
  ENDED: 'KPI_SCORECARD_ENDED',
  ELIGIBILITY: 'KPI_ELIGIBILITY_SET',
} as const;

export const KPI_ASSIGN_KEY = 'kpi.assign';
export const canAssignKpi = (user: AuthenticatedUser) =>
  user.permissionKeys.includes(KPI_ASSIGN_KEY);

const ASSIGNMENT_SELECT = {
  id: true,
  employeeId: true,
  definitionId: true,
  weight: true,
  effectiveFrom: true,
  effectiveTo: true,
  cancelledAt: true,
  definition: { select: { key: true, name: true, sensitivity: true } },
  version: { select: { version: true, unit: true, direction: true } },
  target: {
    select: { thresholdValue: true, targetValue: true, stretchValue: true },
  },
  employee: { select: { firstName: true, lastName: true } },
} satisfies Prisma.KpiAssignmentSelect;
type Row = Prisma.KpiAssignmentGetPayload<{
  select: typeof ASSIGNMENT_SELECT;
}>;

const num = (d: Prisma.Decimal | null) => (d === null ? null : d.toNumber());

type State = 'ACTIVE' | 'UPCOMING' | 'ENDED' | 'CANCELLED';
function stateOf(row: Row, asOf: string): State {
  if (row.cancelledAt) return 'CANCELLED';
  const from = fromDateColumn(row.effectiveFrom) as string;
  const to = fromDateColumn(row.effectiveTo);
  if (from > asOf) return 'UPCOMING';
  if (to !== null && to < asOf) return 'ENDED';
  return 'ACTIVE';
}

function present(row: Row, asOf: string) {
  return {
    id: row.id,
    employeeId: row.employeeId,
    employeeName: `${row.employee.firstName} ${row.employee.lastName}`.trim(),
    definitionId: row.definitionId,
    key: row.definition.key,
    name: row.definition.name,
    sensitivity: row.definition.sensitivity,
    version: row.version.version,
    unit: row.version.unit,
    direction: row.version.direction,
    weight: row.weight.toNumber(),
    effectiveFrom: fromDateColumn(row.effectiveFrom),
    effectiveTo: fromDateColumn(row.effectiveTo),
    state: stateOf(row, asOf),
    target: row.target
      ? {
          thresholdValue: num(row.target.thresholdValue),
          targetValue: num(row.target.targetValue),
          stretchValue: num(row.target.stretchValue),
        }
      : null,
  };
}

interface FieldProblem {
  field: string;
  message: string;
}

function invalid(
  code: string,
  message: string,
  fieldErrors: FieldProblem[],
): never {
  throw new BadRequestException({ code, message, fieldErrors });
}

interface PreparedItem {
  definitionId: string;
  versionId: string;
  weight: number;
  thresholdValue: number | null;
  targetValue: number;
  stretchValue: number | null;
  name: string;
}
interface Prepared {
  items: PreparedItem[];
  from: string;
  to: string | null;
  replace: boolean;
  eligibility: Map<
    string,
    { levelIds: string[]; teamIds: string[]; workProfileIds: string[] }
  >;
}

type Tx = Prisma.TransactionClient;

@Injectable()
export class KpiAssignmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly definitions: KpiDefinitionsService,
    private readonly zone: WorkZoneService,
  ) {}

  private async today(tenantId: string) {
    return zoneDayKey(Date.now(), await this.zone.tenantZone(tenantId));
  }

  private reachWhere(user: AuthenticatedUser): Prisma.EmployeeWhereInput {
    const scope = employeeScopeWhere(user, SecurityPrivilege.WRITE);
    if (scope === null) throw new NotFoundException('Not found.');
    return { AND: [{ tenantId: user.tenantId, isDeleted: false }, scope] };
  }

  private async ownEmployeeId(user: AuthenticatedUser) {
    const own = await this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, userId: user.userId, isDeleted: false },
      select: { id: true },
    });
    return own?.id ?? null;
  }

  async list(user: AuthenticatedUser, query: ListKpiAssignmentsDto) {
    const assigner = canAssignKpi(user);
    const asOf = query.asOf ?? (await this.today(user.tenantId));
    if (query.asOf && !isRealDay(query.asOf)) {
      invalid('KPI_ASSIGNMENT_INVALID', 'Enter a real date.', [
        { field: 'asOf', message: 'Enter a real date.' },
      ]);
    }
    const financial = await this.definitions.mayShowFinancial(user);
    const ownId = assigner ? null : await this.ownEmployeeId(user);
    if (
      !assigner &&
      (!ownId || (query.employeeId && query.employeeId !== ownId))
    ) {
      if (query.employeeId && ownId && query.employeeId !== ownId)
        throw new NotFoundException('Not found.');
      return this.emptyList(assigner, asOf);
    }

    const window: Prisma.KpiAssignmentWhereInput = query.includeInactive
      ? {}
      : {
          effectiveFrom: { lte: toDateColumn(asOf) },
          OR: [
            { effectiveTo: null },
            { effectiveTo: { gte: toDateColumn(asOf) } },
          ],
        };
    const reach = assigner ? this.reachWhere(user) : null;
    const base: Prisma.KpiAssignmentWhereInput = {
      tenantId: user.tenantId,
      cancelledAt: null,
      ...window,
      ...(query.definitionId ? { definitionId: query.definitionId } : {}),
      ...(assigner
        ? query.employeeId
          ? { employeeId: query.employeeId }
          : {}
        : { employeeId: ownId as string }),
    };
    const visible: Prisma.KpiAssignmentWhereInput = {
      ...base,
      ...(reach ? { employee: reach } : {}),
      // An employee never sees a financial measure of their own; the privilege decides for others.
      ...(financial && assigner
        ? {}
        : { definition: { sensitivity: 'STANDARD' } }),
    };
    const rows = await this.prisma.kpiAssignment.findMany({
      where: visible,
      select: ASSIGNMENT_SELECT,
      orderBy: [
        { employee: { lastName: 'asc' } },
        { employeeId: 'asc' },
        { effectiveFrom: 'asc' },
        { definition: { name: 'asc' } },
        { id: 'asc' },
      ],
      take: 500,
    });
    const hiddenFinancial =
      financial && assigner
        ? 0
        : await this.prisma.kpiAssignment.count({
            where: {
              ...base,
              ...(reach ? { employee: reach } : {}),
              definition: { sensitivity: 'FINANCIAL' },
            },
          });
    const outOfScope =
      assigner && reach && query.definitionId
        ? await this.prisma.kpiAssignment.count({
            where: {
              ...base,
              NOT: { employee: reach },
            },
          })
        : 0;

    const items = rows.map((r) => present(r, asOf));
    const totals = new Map<string, number>();
    for (const i of items) {
      if (i.state !== 'ACTIVE') continue;
      totals.set(
        i.employeeId,
        Math.round(((totals.get(i.employeeId) ?? 0) + i.weight) * 100) / 100,
      );
    }
    return {
      asOf,
      assignments: items,
      totals: [...totals.entries()].map(([employeeId, total]) => ({
        employeeId,
        total,
        complete: total === SCORECARD_TOTAL_WEIGHT,
      })),
      expectedTotal: SCORECARD_TOTAL_WEIGHT,
      hiddenFinancial,
      outOfScopeCount: outOfScope,
      canAssign: assigner,
    };
  }

  private emptyList(assigner: boolean, asOf: string) {
    return {
      asOf,
      assignments: [],
      totals: [],
      expectedTotal: SCORECARD_TOTAL_WEIGHT,
      hiddenFinancial: 0,
      outOfScopeCount: 0,
      canAssign: assigner,
    };
  }

  // ---- eligibility -------------------------------------------------------------------------

  private async loadDefinition(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.kpiDefinition.findFirst({
      where: { id, tenantId: user.tenantId },
      select: { id: true, name: true, sensitivity: true },
    });
    if (!row) throw new NotFoundException('Not found.');
    if (
      row.sensitivity === 'FINANCIAL' &&
      !(await this.definitions.mayShowFinancial(user))
    ) {
      throw new NotFoundException('Not found.');
    }
    return row;
  }

  async getEligibility(user: AuthenticatedUser, definitionId: string) {
    const def = await this.loadDefinition(user, definitionId);
    const [rule, levels, teams, workProfiles] = await Promise.all([
      this.prisma.kpiEligibilityRule.findFirst({
        where: { definitionId, tenantId: user.tenantId },
        select: { levelIds: true, teamIds: true, workProfileIds: true },
      }),
      this.prisma.employeeLevel.findMany({
        where: { tenantId: user.tenantId, isActive: true },
        select: { id: true, name: true },
        orderBy: [{ rank: 'asc' }, { name: 'asc' }],
        take: 200,
      }),
      this.prisma.team.findMany({
        where: { tenantId: user.tenantId },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
        take: 500,
      }),
      this.prisma.workProfile.findMany({
        where: { tenantId: user.tenantId, isActive: true },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
        take: 200,
      }),
    ]);
    return {
      definitionId: def.id,
      name: def.name,
      eligibility: rule ?? { levelIds: [], teamIds: [], workProfileIds: [] },
      options: { levels, teams, workProfiles },
    };
  }

  async setEligibility(
    user: AuthenticatedUser,
    definitionId: string,
    dto: SetEligibilityDto,
  ) {
    const def = await this.loadDefinition(user, definitionId);
    if (def.sensitivity === 'FINANCIAL')
      await this.definitions.assertMayManageFinancial(user);
    const checks: Array<[string, string[], Promise<number>]> = [
      [
        'levelIds',
        dto.levelIds,
        this.prisma.employeeLevel.count({
          where: { tenantId: user.tenantId, id: { in: dto.levelIds } },
        }),
      ],
      [
        'teamIds',
        dto.teamIds,
        this.prisma.team.count({
          where: { tenantId: user.tenantId, id: { in: dto.teamIds } },
        }),
      ],
      [
        'workProfileIds',
        dto.workProfileIds,
        this.prisma.workProfile.count({
          where: { tenantId: user.tenantId, id: { in: dto.workProfileIds } },
        }),
      ],
    ];
    const problems: FieldProblem[] = [];
    for (const [field, ids, counted] of checks) {
      if ((await counted) !== ids.length)
        problems.push({ field, message: 'Choose from the list.' });
    }
    if (problems.length)
      invalid('KPI_ASSIGNMENT_INVALID', 'Choose from the list.', problems);

    const data = {
      levelIds: dto.levelIds,
      teamIds: dto.teamIds,
      workProfileIds: dto.workProfileIds,
    };
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.kpiEligibilityRule.findFirst({
        where: { definitionId, tenantId: user.tenantId },
        select: { levelIds: true, teamIds: true, workProfileIds: true },
      });
      await tx.kpiEligibilityRule.upsert({
        where: { definitionId },
        create: { tenantId: user.tenantId, definitionId, ...data },
        update: { ...data, updatedById: user.userId },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.ELIGIBILITY,
          entityType: 'KpiDefinition',
          entityId: definitionId,
          beforeSnapshot: before,
          afterSnapshot: data,
        },
        tx,
      );
      return { definitionId, eligibility: data };
    });
  }

  // ---- scorecards --------------------------------------------------------------------------

  /** Everything that does not depend on the employee: shape, weights, versions, bands, dates. */
  private async prepare(
    user: AuthenticatedUser,
    dto: ScorecardFieldsDto,
  ): Promise<Prepared> {
    const problems: FieldProblem[] = [];
    const today = await this.today(user.tenantId);
    if (!isRealDay(dto.effectiveFrom))
      problems.push({ field: 'effectiveFrom', message: 'Enter a real date.' });
    if (dto.effectiveTo !== undefined && !isRealDay(dto.effectiveTo))
      problems.push({ field: 'effectiveTo', message: 'Enter a real date.' });
    if (problems.length)
      invalid('KPI_ASSIGNMENT_INVALID', 'Enter real dates.', problems);

    if (isRetroactive(dto.effectiveFrom, today)) {
      throw new BadRequestException({
        code: 'KPI_ASSIGNMENT_RETROACTIVE',
        message:
          'A scorecard cannot start in the past; choose today or a later date.',
        fieldErrors: [
          {
            field: 'effectiveFrom',
            message: 'Choose today or a later date.',
          },
        ],
      });
    }
    if (dto.effectiveTo !== undefined && dto.effectiveTo < dto.effectiveFrom) {
      invalid('KPI_ASSIGNMENT_INVALID', 'The end cannot be before the start.', [
        {
          field: 'effectiveTo',
          message: 'Choose a date on or after the start.',
        },
      ]);
    }
    if (dto.items.length === 0) {
      invalid('KPI_ASSIGNMENT_INVALID', 'Add at least one KPI.', [
        { field: 'items', message: 'Add at least one KPI.' },
      ]);
    }
    const seen = new Set<string>();
    dto.items.forEach((item, index) => {
      if (seen.has(item.definitionId))
        problems.push({
          field: `items.${index}.definitionId`,
          message: 'Each KPI can appear once.',
        });
      seen.add(item.definitionId);
    });
    if (problems.length)
      invalid('KPI_ASSIGNMENT_INVALID', 'Each KPI can appear once.', problems);

    const weights = checkWeights(dto.items.map((i) => i.weight));
    if (weights.malformed.length) {
      invalid(
        'KPI_ASSIGNMENT_INVALID',
        'Each weight must be above 0 and no more than 100, with at most two decimals.',
        weights.malformed.map((index) => ({
          field: `items.${index}.weight`,
          message: 'Enter a weight above 0, up to 100.',
        })),
      );
    }
    if (!weights.ok) {
      throw new BadRequestException({
        code: 'KPI_WEIGHT_TOTAL',
        message: `The weights total ${weights.total}; they must total ${weights.expected}.`,
        fieldErrors: [
          {
            field: 'items',
            message: `The weights total ${weights.total}; they must total ${weights.expected}.`,
          },
        ],
        total: weights.total,
        expected: weights.expected,
      });
    }

    const financial = await this.definitions.mayShowFinancial(user);
    const defs = await this.prisma.kpiDefinition.findMany({
      where: {
        tenantId: user.tenantId,
        id: { in: dto.items.map((i) => i.definitionId) },
      },
      select: {
        id: true,
        name: true,
        sensitivity: true,
        isArchived: true,
        eligibility: {
          select: { levelIds: true, teamIds: true, workProfileIds: true },
        },
        versions: {
          where: { status: 'PUBLISHED' },
          select: {
            id: true,
            direction: true,
            effectiveFrom: true,
            effectiveTo: true,
          },
          take: 1,
        },
      },
    });
    const byId = new Map(defs.map((d) => [d.id, d]));
    const to = dto.effectiveTo ?? null;
    const items: PreparedItem[] = [];
    const eligibility: Prepared['eligibility'] = new Map();
    let needsFinancial = false;
    dto.items.forEach((item, index) => {
      const def = byId.get(item.definitionId);
      const field = `items.${index}`;
      if (!def || (def.sensitivity === 'FINANCIAL' && !financial)) {
        problems.push({
          field: `${field}.definitionId`,
          message: 'Choose a KPI from the list.',
        });
        return;
      }
      const published = def.versions[0];
      if (def.isArchived || !published) {
        problems.push({
          field: `${field}.definitionId`,
          message: 'Only a published, active KPI can be assigned.',
        });
        return;
      }
      if (def.sensitivity === 'FINANCIAL') needsFinancial = true;
      const bands = checkTargetBands(published.direction as Direction, {
        thresholdValue: item.thresholdValue ?? null,
        targetValue: item.targetValue,
        stretchValue: item.stretchValue ?? null,
      });
      for (const [key, message] of Object.entries(bands))
        problems.push({ field: `${field}.${key}`, message });
      if (
        !insideVersionWindow(
          { from: dto.effectiveFrom, to },
          {
            effectiveFrom: fromDateColumn(published.effectiveFrom),
            effectiveTo: fromDateColumn(published.effectiveTo),
          },
        )
      ) {
        problems.push({
          field: `${field}.definitionId`,
          message: 'The dates fall outside when this KPI is in force.',
        });
      }
      eligibility.set(
        def.id,
        def.eligibility ?? { levelIds: [], teamIds: [], workProfileIds: [] },
      );
      items.push({
        definitionId: def.id,
        versionId: published.id,
        weight: item.weight,
        thresholdValue: item.thresholdValue ?? null,
        targetValue: item.targetValue,
        stretchValue: item.stretchValue ?? null,
        name: def.name,
      });
    });
    if (problems.length) {
      throw new BadRequestException({
        code: problems.some((p) => p.message.includes('published'))
          ? 'KPI_NOT_PUBLISHED'
          : 'KPI_ASSIGNMENT_INVALID',
        message: 'Fix the highlighted fields and try again.',
        fieldErrors: problems,
      });
    }
    if (needsFinancial) await this.definitions.assertMayManageFinancial(user);
    return {
      items,
      from: dto.effectiveFrom,
      to,
      replace: dto.replaceOverlapping === true,
      eligibility,
    };
  }

  private async profileOf(
    tx: Tx,
    tenantId: string,
    employee: {
      id: string;
      employeeLevelId: string | null;
      teamId: string | null;
    },
    on: string,
  ) {
    const rows = await tx.employeeWorkProfileAssignment.findMany({
      where: {
        tenantId,
        employeeId: employee.id,
        effectiveFrom: { lte: toDateColumn(on) },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: toDateColumn(on) } }],
      },
      select: { profileId: true },
    });
    return {
      levelId: employee.employeeLevelId,
      teamId: employee.teamId,
      workProfileIds: rows.map((r) => r.profileId),
    };
  }

  /** One employee, one transaction, serialised per employee so two saves cannot both win. */
  private async applyOne(
    user: AuthenticatedUser,
    employee: {
      id: string;
      firstName: string;
      lastName: string;
      employeeLevelId: string | null;
      teamId: string | null;
    },
    plan: Prepared,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`kpi-scorecard:${user.tenantId}:${employee.id}`}))`;

      const profile = await this.profileOf(
        tx,
        user.tenantId,
        employee,
        plan.from,
      );
      const ineligible = plan.items.filter(
        (i) => !isEligible(plan.eligibility.get(i.definitionId)!, profile),
      );
      if (ineligible.length) {
        throw new ConflictException({
          code: 'KPI_NOT_ELIGIBLE',
          message: 'This employee is not eligible for one of the KPIs.',
          ineligible: ineligible.map((i) => i.name),
        });
      }

      const existing = await tx.kpiAssignment.findMany({
        where: {
          tenantId: user.tenantId,
          employeeId: employee.id,
          cancelledAt: null,
          OR: [
            { effectiveTo: null },
            { effectiveTo: { gte: toDateColumn(plan.from) } },
          ],
          ...(plan.to ? { effectiveFrom: { lte: toDateColumn(plan.to) } } : {}),
        },
        select: {
          id: true,
          effectiveFrom: true,
          effectiveTo: true,
          definition: { select: { name: true } },
        },
      });
      const windows: ExistingWindow[] = existing.map((r) => ({
        id: r.id,
        from: fromDateColumn(r.effectiveFrom) as string,
        to: fromDateColumn(r.effectiveTo),
      }));
      const overlap = planOverlap({ from: plan.from, to: plan.to }, windows);
      if (overlap.conflicts.length && !plan.replace) {
        throw new ConflictException({
          code: 'KPI_ASSIGNMENT_OVERLAP',
          message:
            'The employee already has a scorecard in those dates; choose to replace it or change the dates.',
          conflicts: existing.map((r) => ({
            name: r.definition.name,
            effectiveFrom: fromDateColumn(r.effectiveFrom),
            effectiveTo: fromDateColumn(r.effectiveTo),
          })),
        });
      }
      const before = existing.map((r) => ({
        id: r.id,
        name: r.definition.name,
        effectiveFrom: fromDateColumn(r.effectiveFrom),
        effectiveTo: fromDateColumn(r.effectiveTo),
      }));
      for (const end of overlap.toEnd) {
        await tx.kpiAssignment.updateMany({
          where: { id: end.id, tenantId: user.tenantId, cancelledAt: null },
          data: {
            effectiveTo: toDateColumn(end.endsOn),
            updatedById: user.userId,
          },
        });
      }
      if (overlap.toCancel.length) {
        await tx.kpiAssignment.updateMany({
          where: {
            id: { in: overlap.toCancel },
            tenantId: user.tenantId,
            cancelledAt: null,
          },
          data: { cancelledAt: new Date(), updatedById: user.userId },
        });
      }
      for (const item of plan.items) {
        await tx.kpiAssignment.create({
          data: {
            tenantId: user.tenantId,
            employeeId: employee.id,
            definitionId: item.definitionId,
            definitionVersionId: item.versionId,
            weight: item.weight,
            effectiveFrom: toDateColumn(plan.from),
            effectiveTo: plan.to ? toDateColumn(plan.to) : null,
            createdById: user.userId,
            target: {
              create: {
                tenantId: user.tenantId,
                thresholdValue: item.thresholdValue,
                targetValue: item.targetValue,
                stretchValue: item.stretchValue,
              },
            },
          },
        });
      }
      const result = {
        employeeId: employee.id,
        effectiveFrom: plan.from,
        effectiveTo: plan.to,
        saved: plan.items.length,
        ended: overlap.toEnd.length,
        cancelled: overlap.toCancel.length,
      };
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.SAVED,
          entityType: 'KpiScorecard',
          entityId: employee.id,
          beforeSnapshot: before,
          afterSnapshot: {
            ...result,
            items: plan.items.map((i) => ({
              name: i.name,
              weight: i.weight,
              targetValue: i.targetValue,
            })),
          },
        },
        tx,
      );
      return result;
    });
  }

  private employeeSelect = {
    id: true,
    firstName: true,
    lastName: true,
    employeeLevelId: true,
    teamId: true,
  } satisfies Prisma.EmployeeSelect;

  async save(user: AuthenticatedUser, dto: SaveScorecardDto) {
    const reach = this.reachWhere(user);
    // Who it is for comes first: someone out of reach is a missing record whatever the rest says.
    const employee = await this.prisma.employee.findFirst({
      where: { AND: [{ id: dto.employeeId }, reach] },
      select: this.employeeSelect,
    });
    if (!employee) throw new NotFoundException('Not found.');
    const plan = await this.prepare(user, dto);
    return this.applyOne(user, employee, plan);
  }

  async bulk(user: AuthenticatedUser, dto: BulkScorecardDto) {
    const reach = this.reachWhere(user);
    const plan = await this.prepare(user, dto);
    const inReach = await this.prisma.employee.findMany({
      where: { AND: [{ id: { in: dto.employeeIds } }, reach] },
      select: this.employeeSelect,
    });
    const saved: Array<{ employeeId: string; saved: number }> = [];
    const skipped: Array<{ employeeId: string; name: string; reason: string }> =
      [];
    for (const employee of inReach) {
      try {
        const r = await this.applyOne(user, employee, plan);
        saved.push({ employeeId: employee.id, saved: r.saved });
      } catch (error) {
        if (!(error instanceof HttpException)) throw error;
        const code = (error.getResponse() as { code?: string }).code;
        if (code !== 'KPI_NOT_ELIGIBLE' && code !== 'KPI_ASSIGNMENT_OVERLAP')
          throw error;
        skipped.push({
          employeeId: employee.id,
          name: `${employee.firstName} ${employee.lastName}`.trim(),
          reason: code,
        });
      }
    }
    return {
      saved,
      skipped,
      // People the caller has no reach to are counted and never named.
      outOfScope: dto.employeeIds.length - inReach.length,
    };
  }

  async end(user: AuthenticatedUser, dto: EndScorecardDto) {
    const reach = this.reachWhere(user);
    if (!isRealDay(dto.effectiveTo)) {
      invalid('KPI_ASSIGNMENT_INVALID', 'Enter a real date.', [
        { field: 'effectiveTo', message: 'Enter a real date.' },
      ]);
    }
    const today = await this.today(user.tenantId);
    if (isRetroactive(dto.effectiveTo, today)) {
      throw new BadRequestException({
        code: 'KPI_ASSIGNMENT_RETROACTIVE',
        message:
          'A scorecard cannot be ended in the past; choose today or a later date.',
        fieldErrors: [
          { field: 'effectiveTo', message: 'Choose today or a later date.' },
        ],
      });
    }
    const employee = await this.prisma.employee.findFirst({
      where: { AND: [{ id: dto.employeeId }, reach] },
      select: { id: true },
    });
    if (!employee) throw new NotFoundException('Not found.');
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`kpi-scorecard:${user.tenantId}:${employee.id}`}))`;
      const open = await tx.kpiAssignment.findMany({
        where: {
          tenantId: user.tenantId,
          employeeId: employee.id,
          cancelledAt: null,
          OR: [
            { effectiveTo: null },
            { effectiveTo: { gt: toDateColumn(dto.effectiveTo) } },
          ],
        },
        select: { id: true, effectiveFrom: true },
      });
      if (open.length === 0) throw new NotFoundException('Not found.');
      const ends = open.filter(
        (r) => (fromDateColumn(r.effectiveFrom) as string) <= dto.effectiveTo,
      );
      const cancels = open.filter(
        (r) => (fromDateColumn(r.effectiveFrom) as string) > dto.effectiveTo,
      );
      if (ends.length) {
        await tx.kpiAssignment.updateMany({
          where: {
            id: { in: ends.map((r) => r.id) },
            tenantId: user.tenantId,
            cancelledAt: null,
          },
          data: {
            effectiveTo: toDateColumn(dto.effectiveTo),
            updatedById: user.userId,
          },
        });
      }
      if (cancels.length) {
        await tx.kpiAssignment.updateMany({
          where: {
            id: { in: cancels.map((r) => r.id) },
            tenantId: user.tenantId,
            cancelledAt: null,
          },
          data: { cancelledAt: new Date(), updatedById: user.userId },
        });
      }
      const result = {
        employeeId: employee.id,
        effectiveTo: dto.effectiveTo,
        ended: ends.length,
        cancelled: cancels.length,
      };
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.ENDED,
          entityType: 'KpiScorecard',
          entityId: employee.id,
          beforeSnapshot: { open: open.length },
          afterSnapshot: result,
        },
        tx,
      );
      return result;
    });
  }
}
