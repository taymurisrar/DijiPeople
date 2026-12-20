import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, SecurityAccessLevel, SecurityPrivilege } from '@prisma/client';
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { resolveEffectiveAccessLevel } from '../../common/security/rbac-query-scope';
import { employeeScopeWhere } from '../../common/security/employee-scope';
import { AuditService } from '../audit/audit.service';
import type {
  CreateEmployeeSkillDto,
  ListEmployeeSkillsDto,
  UpdateEmployeeSkillDto,
} from './dto/employee-skills.dto';
import { windowsCollide } from './retainer-math';
import { normaliseSkill } from './work-planning-math';

/*
 * DP-MASTER WP-15.S2 residual 1. The skills a person holds, effective-dated and
 * verifiable. It reuses employees.read / employees.update: the matrix already says
 * who may see and change people.
 *
 * An employee sees their own skills and never changes them: write needs an EMPLOYEES
 * update level above SELF, so a person cannot grant themselves a skill that the
 * forecast would then treat as capacity. A verifier cannot verify their own skill.
 * Every change is audited with before and after.
 */
const AUDIT = {
  CREATED: 'EMPLOYEE_SKILL_CREATED',
  UPDATED: 'EMPLOYEE_SKILL_UPDATED',
  VERIFIED: 'EMPLOYEE_SKILL_VERIFIED',
  REVOKED: 'EMPLOYEE_SKILL_REVOKED',
  DELETED: 'EMPLOYEE_SKILL_DELETED',
} as const;

const SELECT = {
  id: true,
  employeeId: true,
  skill: true,
  displayName: true,
  proficiency: true,
  verificationStatus: true,
  verifiedAt: true,
  verifiedById: true,
  effectiveFrom: true,
  effectiveTo: true,
  createdAt: true,
  employee: { select: { firstName: true, lastName: true, userId: true } },
} satisfies Prisma.EmployeeSkillSelect;

type Row = Prisma.EmployeeSkillGetPayload<{ select: typeof SELECT }>;
const day = (d: Date) => d.toISOString().slice(0, 10);

function present(row: Row) {
  return {
    id: row.id,
    employeeId: row.employeeId,
    employeeName: `${row.employee.firstName} ${row.employee.lastName}`.trim(),
    skill: row.skill,
    displayName: row.displayName,
    proficiency: row.proficiency,
    verificationStatus: row.verificationStatus,
    verifiedAt: row.verifiedAt ? row.verifiedAt.toISOString() : null,
    verifiedById: row.verifiedById,
    effectiveFrom: day(row.effectiveFrom),
    effectiveTo: row.effectiveTo ? day(row.effectiveTo) : null,
  };
}

function problem(code: string, message: string): never {
  throw new BadRequestException({ code, message });
}

function calendarDate(value: string, field: string): Date {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value ||
    parsed.getUTCFullYear() < 2000 ||
    parsed.getUTCFullYear() > 2100
  ) {
    problem('EMPLOYEE_SKILL_DATE_INVALID', `${field} is not a valid date.`);
  }
  return parsed;
}

/**
 * Whether this caller's employee-write reach is wider than their own record. The screen
 * reads it as a server-derived flag instead of guessing from the employees.update key,
 * which an employee holds for editing their own profile.
 */
export function canWriteSkills(user: AuthenticatedUser): boolean {
  const level = resolveEffectiveAccessLevel(
    user,
    ENTITY_KEYS.EMPLOYEES,
    SecurityPrivilege.WRITE,
  );
  return !(
    level === SecurityAccessLevel.NONE ||
    level === SecurityAccessLevel.SELF ||
    level === SecurityAccessLevel.USER
  );
}

export function assertCanWriteSkills(user: AuthenticatedUser) {
  if (!canWriteSkills(user)) {
    throw new ForbiddenException({
      code: 'EMPLOYEE_SKILLS_WRITE_REACH_REQUIRED',
      message: 'Skills are recorded by someone who manages the person.',
    });
  }
}

@Injectable()
export class EmployeeSkillsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(user: AuthenticatedUser, query: ListEmployeeSkillsDto) {
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    if (scope === null) return { skills: [] };
    const asOf = query.asOf ? calendarDate(query.asOf, 'asOf') : null;
    const rows = await this.prisma.employeeSkill.findMany({
      where: {
        tenantId: user.tenantId,
        ...(query.employeeId ? { employeeId: query.employeeId } : {}),
        ...(asOf
          ? {
              effectiveFrom: { lte: asOf },
              OR: [{ effectiveTo: null }, { effectiveTo: { gte: asOf } }],
            }
          : {}),
        employee: {
          AND: [{ tenantId: user.tenantId, isDeleted: false }, scope],
        },
      },
      select: SELECT,
      orderBy: [
        { employeeId: 'asc' },
        { skill: 'asc' },
        { effectiveFrom: 'desc' },
      ],
      take: 2000,
    });
    return { skills: rows.map(present) };
  }

  /** The caller's own skills, whatever their reach on other people. */
  async mine(user: AuthenticatedUser) {
    const rows = await this.prisma.employeeSkill.findMany({
      where: {
        tenantId: user.tenantId,
        employee: {
          tenantId: user.tenantId,
          userId: user.userId,
          isDeleted: false,
        },
      },
      select: SELECT,
      orderBy: [{ skill: 'asc' }, { effectiveFrom: 'desc' }],
      take: 500,
    });
    // canManage is derived here, from the caller reach on people, never from the client.
    return { skills: rows.map(present), canManage: canWriteSkills(user) };
  }

  async create(user: AuthenticatedUser, dto: CreateEmployeeSkillDto) {
    const skill = normaliseSkill(dto.skill);
    if (!skill)
      problem('EMPLOYEE_SKILL_INVALID', 'The skill is empty or too long.');
    const from = calendarDate(dto.effectiveFrom, 'effectiveFrom');
    const to = dto.effectiveTo
      ? calendarDate(dto.effectiveTo, 'effectiveTo')
      : null;
    if (to && to < from) {
      problem(
        'EMPLOYEE_SKILL_WINDOW_INVALID',
        'The end date is before the start date.',
      );
    }
    await this.assertWriteReach(user, dto.employeeId);
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT "id" FROM "Employee"
          WHERE "id" = ${dto.employeeId} AND "tenantId" = ${user.tenantId}
          FOR UPDATE`;
        const existing = await tx.employeeSkill.findMany({
          where: { tenantId: user.tenantId, employeeId: dto.employeeId, skill },
          select: { effectiveFrom: true, effectiveTo: true },
        });
        const next = {
          effectiveFrom: dto.effectiveFrom,
          effectiveTo: dto.effectiveTo ?? null,
        };
        if (
          existing.some((e) =>
            windowsCollide(
              {
                effectiveFrom: day(e.effectiveFrom),
                effectiveTo: e.effectiveTo ? day(e.effectiveTo) : null,
              },
              next,
            ),
          )
        ) {
          throw new ConflictException({
            code: 'EMPLOYEE_SKILL_WINDOW_OVERLAP',
            message:
              'The person already holds this skill over part of that window.',
          });
        }
        const created = await tx.employeeSkill.create({
          data: {
            tenantId: user.tenantId,
            employeeId: dto.employeeId,
            skill,
            displayName: dto.skill.trim().slice(0, 60),
            proficiency: dto.proficiency,
            effectiveFrom: from,
            effectiveTo: to,
            createdById: user.userId,
            updatedById: user.userId,
          },
          select: SELECT,
        });
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.CREATED,
            entityType: 'EmployeeSkill',
            entityId: created.id,
            beforeSnapshot: null,
            afterSnapshot: present(created),
          },
          tx,
        );
        return { skill: present(created) };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'EMPLOYEE_SKILL_WINDOW_OVERLAP',
          message: 'The person already holds this skill from that date.',
        });
      }
      throw error;
    }
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateEmployeeSkillDto,
  ) {
    const row = await this.findWritable(user, id);
    const to = dto.effectiveTo
      ? calendarDate(dto.effectiveTo, 'effectiveTo')
      : undefined;
    if (to && to < row.effectiveFrom) {
      problem(
        'EMPLOYEE_SKILL_WINDOW_INVALID',
        'The end date is before the start date.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      // A proficiency change is a new claim: it must be verified again.
      const updated = await tx.employeeSkill.updateMany({
        where: { id, tenantId: user.tenantId },
        data: {
          ...(dto.proficiency
            ? {
                proficiency: dto.proficiency,
                ...(dto.proficiency !== row.proficiency
                  ? {
                      verificationStatus: 'UNVERIFIED' as const,
                      verifiedAt: null,
                      verifiedById: null,
                    }
                  : {}),
              }
            : {}),
          ...(to ? { effectiveTo: to } : {}),
          updatedById: user.userId,
        },
      });
      if (updated.count !== 1) throw new NotFoundException('Skill not found.');
      const after = await tx.employeeSkill.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.UPDATED,
          entityType: 'EmployeeSkill',
          entityId: id,
          beforeSnapshot: present(row),
          afterSnapshot: present(after),
        },
        tx,
      );
      return { skill: present(after) };
    });
  }

  async verify(user: AuthenticatedUser, id: string, revoke: boolean) {
    const row = await this.findWritable(user, id);
    if (!revoke && row.employee.userId === user.userId) {
      throw new ForbiddenException({
        code: 'EMPLOYEE_SKILL_SELF_VERIFICATION',
        message: 'A skill cannot be verified by the person who holds it.',
      });
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.employeeSkill.updateMany({
        where: { id, tenantId: user.tenantId },
        data: {
          verificationStatus: revoke ? 'REVOKED' : 'VERIFIED',
          verifiedAt: new Date(),
          verifiedById: user.userId,
          updatedById: user.userId,
        },
      });
      const after = await tx.employeeSkill.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: revoke ? AUDIT.REVOKED : AUDIT.VERIFIED,
          entityType: 'EmployeeSkill',
          entityId: id,
          beforeSnapshot: present(row),
          afterSnapshot: present(after),
        },
        tx,
      );
      return { skill: present(after) };
    });
  }

  async remove(user: AuthenticatedUser, id: string) {
    const row = await this.findWritable(user, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.employeeSkill.deleteMany({
        where: { id, tenantId: user.tenantId },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.DELETED,
          entityType: 'EmployeeSkill',
          entityId: id,
          beforeSnapshot: present(row),
          afterSnapshot: null,
        },
        tx,
      );
    });
    return { deleted: true };
  }

  private async assertWriteReach(user: AuthenticatedUser, employeeId: string) {
    assertCanWriteSkills(user);
    const scope = employeeScopeWhere(user, SecurityPrivilege.WRITE);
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

  private async findWritable(user: AuthenticatedUser, id: string) {
    assertCanWriteSkills(user);
    const scope = employeeScopeWhere(user, SecurityPrivilege.WRITE);
    const row =
      scope === null
        ? null
        : await this.prisma.employeeSkill.findFirst({
            where: {
              id,
              tenantId: user.tenantId,
              employee: {
                AND: [{ tenantId: user.tenantId, isDeleted: false }, scope],
              },
            },
            select: SELECT,
          });
    if (!row) throw new NotFoundException('Skill not found.');
    return row;
  }
}
