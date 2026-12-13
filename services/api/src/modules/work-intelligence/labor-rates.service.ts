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
  CreateLaborRateDto,
  EndLaborRateDto,
  ListLaborRatesDto,
} from './dto/work-intelligence.dto';
import { planRateChange } from './labor-rate-math';

/*
 * DP-MASTER WP-15.S1 (M08). Internal cost and billable rates of people: confidential.
 *
 * Effective-dated and append-only in spirit. A rate is never rewritten: a change adds
 * a new row beginning on its effective date and, in the same transaction, ends the
 * open rate it replaces the day before. Overlapping windows for one person and kind
 * are refused. Every change is audited with before and after. Rates leave this
 * service only through routes guarded by labor-rates.read; no other response carries
 * a rate field.
 */
const AUDIT = {
  CREATED: 'LABOR_RATE_CREATED',
  ENDED: 'LABOR_RATE_ENDED',
} as const;

const SELECT = {
  id: true,
  employeeId: true,
  kind: true,
  amount: true,
  currency: true,
  effectiveFrom: true,
  effectiveTo: true,
  createdById: true,
  createdAt: true,
  employee: { select: { firstName: true, lastName: true } },
} satisfies Prisma.LaborRateSelect;

type Row = Prisma.LaborRateGetPayload<{ select: typeof SELECT }>;

const day = (d: Date) => d.toISOString().slice(0, 10);

function present(row: Row) {
  return {
    id: row.id,
    employeeId: row.employeeId,
    employeeName: `${row.employee.firstName} ${row.employee.lastName}`.trim(),
    kind: row.kind,
    amount: row.amount.toFixed(4),
    currency: row.currency,
    effectiveFrom: day(row.effectiveFrom),
    effectiveTo: row.effectiveTo ? day(row.effectiveTo) : null,
    createdAt: row.createdAt.toISOString(),
  };
}

function problem(code: string, message: string): never {
  throw new BadRequestException({ code, message });
}

function assertCalendarDate(value: string, field: string) {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  ) {
    problem('LABOR_RATE_DATE_INVALID', `${field} is not a calendar date.`);
  }
  const year = parsed.getUTCFullYear();
  if (year < 2000 || year > 2100) {
    problem('LABOR_RATE_DATE_INVALID', `${field} is out of range.`);
  }
  return parsed;
}

function assertCurrency(code: string) {
  // ISO 4217 is a closed list; Node ships it. Pattern-only when the runtime lacks it.
  const supported = (
    Intl as unknown as { supportedValuesOf?: (key: string) => string[] }
  ).supportedValuesOf;
  const known =
    typeof supported === 'function' ? new Set(supported('currency')) : null;
  if (known && !known.has(code)) {
    problem(
      'LABOR_RATE_CURRENCY_INVALID',
      'The currency is not an ISO 4217 code.',
    );
  }
}

@Injectable()
export class LaborRatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(user: AuthenticatedUser, query: ListLaborRatesDto) {
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    if (scope === null) return { rates: [] };
    const rows = await this.prisma.laborRate.findMany({
      where: {
        tenantId: user.tenantId,
        ...(query.kind ? { kind: query.kind } : {}),
        ...(query.employeeId ? { employeeId: query.employeeId } : {}),
        employee: { AND: [{ tenantId: user.tenantId }, scope] },
      },
      select: SELECT,
      orderBy: [
        { employeeId: 'asc' },
        { kind: 'asc' },
        { effectiveFrom: 'desc' },
      ],
      take: 1000,
    });
    return { rates: rows.map(present) };
  }

  async create(user: AuthenticatedUser, dto: CreateLaborRateDto) {
    const from = assertCalendarDate(dto.effectiveFrom, 'effectiveFrom');
    const to = dto.effectiveTo
      ? assertCalendarDate(dto.effectiveTo, 'effectiveTo')
      : null;
    assertCurrency(dto.currency);
    if (to && to < from) {
      problem(
        'LABOR_RATE_WINDOW_INVALID',
        'The end date is before the start date.',
      );
    }
    const amount = new Prisma.Decimal(dto.amount);
    if (!amount.isFinite() || amount.lte(0)) {
      problem(
        'LABOR_RATE_AMOUNT_INVALID',
        'The rate must be greater than zero.',
      );
    }
    await this.assertReach(user, dto.employeeId);

    try {
      return await this.prisma.$transaction(async (tx) => {
        // Serialise rate changes for one person so two concurrent changes cannot both
        // find the same open rate and both end it.
        await tx.$queryRaw`
          SELECT "id" FROM "Employee"
          WHERE "id" = ${dto.employeeId} AND "tenantId" = ${user.tenantId}
          FOR UPDATE`;
        const existing = await tx.laborRate.findMany({
          where: {
            tenantId: user.tenantId,
            employeeId: dto.employeeId,
            kind: dto.kind,
          },
          select: {
            id: true,
            amount: true,
            currency: true,
            effectiveFrom: true,
            effectiveTo: true,
          },
        });
        const plan = planRateChange(
          existing.map((r) => ({
            id: r.id,
            amount: r.amount,
            currency: r.currency,
            effectiveFrom: day(r.effectiveFrom),
            effectiveTo: r.effectiveTo ? day(r.effectiveTo) : null,
          })),
          {
            effectiveFrom: dto.effectiveFrom,
            effectiveTo: dto.effectiveTo ?? null,
          },
        );
        if (!plan.ok) {
          throw new ConflictException({
            code: 'LABOR_RATE_WINDOW_OVERLAP',
            message:
              'This rate overlaps another effective window for the same person and kind.',
          });
        }
        let ended: Row | null = null;
        let before: ReturnType<typeof present> | null = null;
        if (plan.endPrevious) {
          const previous = await tx.laborRate.findFirstOrThrow({
            where: { id: plan.endPrevious.id, tenantId: user.tenantId },
            select: SELECT,
          });
          before = present(previous);
          // updateMany with the tenant and the open-rate condition: a stale read
          // cannot end a rate someone else already ended.
          const updated = await tx.laborRate.updateMany({
            where: {
              id: plan.endPrevious.id,
              tenantId: user.tenantId,
              effectiveTo: null,
            },
            data: {
              effectiveTo: assertCalendarDate(
                plan.endPrevious.effectiveTo,
                'effectiveTo',
              ),
            },
          });
          if (updated.count !== 1) {
            throw new ConflictException({
              code: 'LABOR_RATE_CHANGED',
              message: 'The current rate changed; reload and try again.',
            });
          }
          ended = await tx.laborRate.findFirstOrThrow({
            where: { id: plan.endPrevious.id, tenantId: user.tenantId },
            select: SELECT,
          });
        }
        const created = await tx.laborRate.create({
          data: {
            tenantId: user.tenantId,
            employeeId: dto.employeeId,
            kind: dto.kind,
            amount,
            currency: dto.currency,
            effectiveFrom: from,
            effectiveTo: to,
            createdById: user.userId,
          },
          select: SELECT,
        });
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.CREATED,
            entityType: 'LaborRate',
            entityId: created.id,
            beforeSnapshot: before ? { endedRate: before } : null,
            afterSnapshot: {
              rate: present(created),
              endedRate: ended ? present(ended) : null,
            },
          },
          tx,
        );
        return {
          rate: present(created),
          endedRate: ended ? present(ended) : null,
        };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'LABOR_RATE_WINDOW_OVERLAP',
          message: 'A rate already begins on that date.',
        });
      }
      throw error;
    }
  }

  /** Close an open rate on a date. The row is kept; nothing else about it changes. */
  async end(user: AuthenticatedUser, id: string, dto: EndLaborRateDto) {
    const to = assertCalendarDate(dto.effectiveTo, 'effectiveTo');
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    return this.prisma.$transaction(async (tx) => {
      const row =
        scope === null
          ? null
          : await tx.laborRate.findFirst({
              where: {
                id,
                tenantId: user.tenantId,
                employee: { AND: [{ tenantId: user.tenantId }, scope] },
              },
              select: SELECT,
            });
      if (!row) throw new NotFoundException('Labor rate not found.');
      if (row.effectiveTo) {
        throw new ConflictException({
          code: 'LABOR_RATE_ALREADY_ENDED',
          message: 'This rate already has an end date.',
        });
      }
      if (to < row.effectiveFrom) {
        problem(
          'LABOR_RATE_WINDOW_INVALID',
          'The end date is before the start date.',
        );
      }
      const updated = await tx.laborRate.updateMany({
        where: { id, tenantId: user.tenantId, effectiveTo: null },
        data: { effectiveTo: to },
      });
      if (updated.count !== 1) {
        throw new ConflictException({
          code: 'LABOR_RATE_CHANGED',
          message: 'The rate changed; reload and try again.',
        });
      }
      const after = await tx.laborRate.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.ENDED,
          entityType: 'LaborRate',
          entityId: id,
          beforeSnapshot: present(row),
          afterSnapshot: present(after),
        },
        tx,
      );
      return { rate: present(after) };
    });
  }

  private async assertReach(user: AuthenticatedUser, employeeId: string) {
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    const employee =
      scope === null
        ? null
        : await this.prisma.employee.findFirst({
            where: {
              AND: [
                { id: employeeId, tenantId: user.tenantId, isDeleted: false },
                scope,
              ],
            },
            select: { id: true },
          });
    if (!employee) throw new NotFoundException('Employee not found.');
  }
}
