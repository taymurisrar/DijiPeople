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
  CreateSkillRequirementDto,
  ListSkillRequirementsDto,
  RequirementTargetType,
  SkillMatrixQueryDto,
  UpdateSkillRequirementDto,
} from './dto/skill-requirements.dto';
import { csvCell, evaluateGap, type GapStatus } from './skill-gap';
import { effectiveRank, levelFor, type ScaleLevel } from './skill-scale';
import { canManageSkills, SkillsService } from './skills.service';

/*
 * DP-MASTER WP-12.S2. What a level, job title or work profile needs, and the per-person gap
 * against what people hold. Requirements are written with skills.manage and read with
 * skills.read. The matrix is the sensitive part: it lists people, so it follows the caller's
 * EMPLOYEES read reach exactly (an employee sees their own row, a manager their reporting
 * line) and people outside that reach are counted, never named.
 */
const AUDIT = {
  CREATED: 'SKILL_REQUIREMENT_CREATED',
  UPDATED: 'SKILL_REQUIREMENT_UPDATED',
  ARCHIVED: 'SKILL_REQUIREMENT_ARCHIVED',
  RESTORED: 'SKILL_REQUIREMENT_RESTORED',
  EXPORTED: 'SKILL_MATRIX_EXPORTED',
} as const;

const SELECT = {
  id: true,
  skillId: true,
  targetType: true,
  targetId: true,
  minRank: true,
  isMandatory: true,
  graceDays: true,
  isArchived: true,
  archivedAt: true,
  createdAt: true,
  definition: { select: { name: true, key: true, isArchived: true } },
} satisfies Prisma.SkillRequirementSelect;
type Row = Prisma.SkillRequirementGetPayload<{ select: typeof SELECT }>;

const MAX_EXPORT_ROWS = 5000;

function present(row: Row, scale: readonly ScaleLevel[], targetName?: string) {
  return {
    id: row.id,
    skillId: row.skillId,
    skillName: row.definition.name,
    targetType: row.targetType,
    targetId: row.targetId,
    targetName: targetName ?? null,
    minRank: row.minRank,
    minLabel: levelFor(scale, row.minRank)?.label ?? String(row.minRank),
    isMandatory: row.isMandatory,
    graceDays: row.graceDays,
    isArchived: row.isArchived,
  };
}

function fieldProblem(code: string, message: string, field: string): never {
  throw new BadRequestException({
    code,
    message,
    fieldErrors: [{ field, message }],
  });
}

const dayOnly = (d: Date) => d.toISOString().slice(0, 10);

@Injectable()
export class SkillRequirementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly skills: SkillsService,
  ) {}

  async list(user: AuthenticatedUser, query: ListSkillRequirementsDto) {
    const scale = await this.skills.scaleFor(user.tenantId);
    const rows = await this.prisma.skillRequirement.findMany({
      where: {
        tenantId: user.tenantId,
        ...(query.includeArchived && canManageSkills(user)
          ? {}
          : { isArchived: false }),
        ...(query.targetType ? { targetType: query.targetType } : {}),
        ...(query.targetId ? { targetId: query.targetId } : {}),
        ...(query.skillId ? { skillId: query.skillId } : {}),
      },
      select: SELECT,
      orderBy: [{ targetType: 'asc' }, { targetId: 'asc' }, { id: 'asc' }],
      take: 1000,
    });
    const names = await this.targetNames(user.tenantId, rows);
    return {
      requirements: rows.map((r) =>
        present(r, scale, names.get(`${r.targetType}:${r.targetId}`)),
      ),
      scale,
      canManage: canManageSkills(user),
    };
  }

  async create(user: AuthenticatedUser, dto: CreateSkillRequirementDto) {
    const scale = await this.skills.scaleFor(user.tenantId);
    if (!levelFor(scale, dto.minRank)) {
      fieldProblem(
        'SKILL_REQUIREMENT_LEVEL_UNKNOWN',
        'That level is not on the proficiency scale.',
        'minRank',
      );
    }
    const targetName = await this.assertTarget(
      user.tenantId,
      dto.targetType,
      dto.targetId,
    );
    try {
      return await this.prisma.$transaction(async (tx) => {
        const definition = await tx.skillDefinition.findFirst({
          where: { id: dto.skillId, tenantId: user.tenantId },
          select: { id: true, isArchived: true },
        });
        if (!definition) {
          fieldProblem(
            'SKILL_REQUIREMENT_UNKNOWN_SKILL',
            'That skill is not in the catalogue.',
            'skillId',
          );
        }
        if (definition.isArchived) {
          fieldProblem(
            'SKILL_REQUIREMENT_ARCHIVED_SKILL',
            'That skill is archived.',
            'skillId',
          );
        }
        const created = await tx.skillRequirement.create({
          data: {
            tenantId: user.tenantId,
            skillId: dto.skillId,
            targetType: dto.targetType,
            targetId: dto.targetId,
            minRank: dto.minRank,
            isMandatory: dto.isMandatory ?? true,
            graceDays: dto.graceDays ?? 0,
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
            entityType: 'SkillRequirement',
            entityId: created.id,
            beforeSnapshot: null,
            afterSnapshot: present(created, scale, targetName),
          },
          tx,
        );
        return { requirement: present(created, scale, targetName) };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'SKILL_REQUIREMENT_DUPLICATE',
          message: 'That target already has a requirement for this skill.',
          fieldErrors: [
            { field: 'skillId', message: 'A requirement for it exists.' },
          ],
        });
      }
      throw error;
    }
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateSkillRequirementDto,
  ) {
    const scale = await this.skills.scaleFor(user.tenantId);
    if (dto.minRank !== undefined && !levelFor(scale, dto.minRank)) {
      fieldProblem(
        'SKILL_REQUIREMENT_LEVEL_UNKNOWN',
        'That level is not on the proficiency scale.',
        'minRank',
      );
    }
    const row = await this.find(user, id);
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.skillRequirement.updateMany({
        where: { id, tenantId: user.tenantId },
        data: {
          ...(dto.minRank !== undefined ? { minRank: dto.minRank } : {}),
          ...(dto.isMandatory !== undefined
            ? { isMandatory: dto.isMandatory }
            : {}),
          ...(dto.graceDays !== undefined ? { graceDays: dto.graceDays } : {}),
          updatedById: user.userId,
        },
      });
      if (updated.count !== 1) throw new NotFoundException('Not found.');
      const after = await tx.skillRequirement.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.UPDATED,
          entityType: 'SkillRequirement',
          entityId: id,
          beforeSnapshot: present(row, scale),
          afterSnapshot: present(after, scale),
        },
        tx,
      );
      return { requirement: present(after, scale) };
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
    const scale = await this.skills.scaleFor(user.tenantId);
    const row = await this.find(user, id);
    if (row.isArchived === archived) {
      throw new ConflictException({
        code: archived
          ? 'SKILL_REQUIREMENT_ALREADY_ARCHIVED'
          : 'SKILL_REQUIREMENT_NOT_ARCHIVED',
        message: archived
          ? 'The requirement is already archived.'
          : 'The requirement is not archived.',
      });
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.skillRequirement.updateMany({
        where: { id, tenantId: user.tenantId },
        data: {
          isArchived: archived,
          archivedAt: archived ? new Date() : null,
          updatedById: user.userId,
        },
      });
      const after = await tx.skillRequirement.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: archived ? AUDIT.ARCHIVED : AUDIT.RESTORED,
          entityType: 'SkillRequirement',
          entityId: id,
          beforeSnapshot: present(row, scale),
          afterSnapshot: present(after, scale),
        },
        tx,
      );
      return { requirement: present(after, scale) };
    });
  }

  /**
   * One page of people in the caller's reach with their gap on every requirement that
   * applies to them. The page is cut in the database; requirements and held skills are then
   * read for that page only, in two queries, whatever its size.
   */
  async matrix(
    user: AuthenticatedUser,
    query: SkillMatrixQueryDto,
    now: Date = new Date(),
  ) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 25;
    const scale = await this.skills.scaleFor(user.tenantId);
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    const filters: Prisma.EmployeeWhereInput[] = [
      { tenantId: user.tenantId, isDeleted: false },
      ...(query.employeeLevelId
        ? [{ employeeLevelId: query.employeeLevelId }]
        : []),
      ...(query.designationId ? [{ designationId: query.designationId }] : []),
      ...(query.teamId ? [{ teamId: query.teamId }] : []),
    ];
    const everyone = await this.prisma.employee.count({
      where: { AND: filters },
    });
    if (scope === null) {
      return this.emptyMatrix(page, pageSize, everyone, scale);
    }
    const where: Prisma.EmployeeWhereInput = { AND: [...filters, scope] };
    const total = await this.prisma.employee.count({ where });
    const people = await this.prisma.employee.findMany({
      where,
      select: {
        id: true,
        firstName: true,
        lastName: true,
        hireDate: true,
        employeeLevelId: true,
        designationId: true,
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    const rows = await this.gapRows(user, people, scale, now);
    return {
      rows,
      total,
      page,
      pageSize,
      // People the filters match but the caller may not see: counted, never named.
      outOfScopeCount: Math.max(0, everyone - total),
      scale,
    };
  }

  async exportMatrix(
    user: AuthenticatedUser,
    query: SkillMatrixQueryDto,
    now: Date = new Date(),
  ) {
    const scale = await this.skills.scaleFor(user.tenantId);
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    const lines = [
      [
        'Employee',
        'Skill',
        'Requirement',
        'Minimum level',
        'Held level',
        'Verified',
        'Status',
        'Gap',
      ]
        .map(csvCell)
        .join(','),
    ];
    let exported = 0;
    if (scope !== null) {
      const where: Prisma.EmployeeWhereInput = {
        AND: [
          { tenantId: user.tenantId, isDeleted: false },
          ...(query.employeeLevelId
            ? [{ employeeLevelId: query.employeeLevelId }]
            : []),
          ...(query.designationId
            ? [{ designationId: query.designationId }]
            : []),
          ...(query.teamId ? [{ teamId: query.teamId }] : []),
          scope,
        ],
      };
      for (let skip = 0; skip < MAX_EXPORT_ROWS; skip += 200) {
        const people = await this.prisma.employee.findMany({
          where,
          select: {
            id: true,
            firstName: true,
            lastName: true,
            hireDate: true,
            employeeLevelId: true,
            designationId: true,
          },
          orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
          skip,
          take: 200,
        });
        if (people.length === 0) break;
        for (const row of await this.gapRows(user, people, scale, now)) {
          for (const r of row.requirements) {
            exported += 1;
            lines.push(
              [
                row.name,
                r.skillName,
                r.isMandatory ? 'Mandatory' : 'Desired',
                r.minLabel,
                r.heldLabel,
                r.verified === null ? '' : r.verified ? 'Yes' : 'No',
                r.status,
                r.gap,
              ]
                .map((c) => csvCell(c))
                .join(','),
            );
          }
        }
        if (people.length < 200) break;
      }
    }
    await this.audit.log({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: AUDIT.EXPORTED,
      entityType: 'SkillMatrix',
      entityId: user.tenantId,
      beforeSnapshot: null,
      afterSnapshot: {
        filters: {
          employeeLevelId: query.employeeLevelId ?? null,
          designationId: query.designationId ?? null,
          teamId: query.teamId ?? null,
        },
        lines: exported,
      },
    });
    return {
      filename: `skills-matrix-${dayOnly(now)}.csv`,
      csv: lines.join('\r\n') + '\r\n',
      lines: exported,
    };
  }

  private emptyMatrix(
    page: number,
    pageSize: number,
    everyone: number,
    scale: ScaleLevel[],
  ) {
    return {
      rows: [],
      total: 0,
      page,
      pageSize,
      outOfScopeCount: everyone,
      scale,
    };
  }

  private async gapRows(
    user: AuthenticatedUser,
    people: Array<{
      id: string;
      firstName: string;
      lastName: string;
      hireDate: Date;
      employeeLevelId: string | null;
      designationId: string | null;
    }>,
    scale: readonly ScaleLevel[],
    now: Date,
  ) {
    if (people.length === 0) return [];
    const today = new Date(`${dayOnly(now)}T00:00:00.000Z`);
    const profiles = await this.prisma.employeeWorkProfileAssignment.findMany({
      where: {
        tenantId: user.tenantId,
        employeeId: { in: people.map((p) => p.id) },
        effectiveFrom: { lte: today },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: today } }],
      },
      select: { employeeId: true, profileId: true },
    });
    const profilesOf = new Map<string, string[]>();
    for (const p of profiles) {
      profilesOf.set(p.employeeId, [
        ...(profilesOf.get(p.employeeId) ?? []),
        p.profileId,
      ]);
    }
    const levelIds = [
      ...new Set(people.map((p) => p.employeeLevelId).filter(Boolean)),
    ] as string[];
    const titleIds = [
      ...new Set(people.map((p) => p.designationId).filter(Boolean)),
    ] as string[];
    const profileIds = [...new Set(profiles.map((p) => p.profileId))];
    const requirements = await this.prisma.skillRequirement.findMany({
      where: {
        tenantId: user.tenantId,
        isArchived: false,
        definition: { isArchived: false },
        OR: [
          { targetType: 'EMPLOYEE_LEVEL', targetId: { in: levelIds } },
          { targetType: 'JOB_TITLE', targetId: { in: titleIds } },
          { targetType: 'WORK_PROFILE', targetId: { in: profileIds } },
        ],
      },
      select: {
        ...SELECT,
        createdAt: true,
      },
      orderBy: [{ id: 'asc' }],
    });
    const keys = [...new Set(requirements.map((r) => r.definition.key))];
    const held = keys.length
      ? await this.prisma.employeeSkill.findMany({
          where: {
            tenantId: user.tenantId,
            employeeId: { in: people.map((p) => p.id) },
            skill: { in: keys },
            verificationStatus: { not: 'REVOKED' },
            effectiveFrom: { lte: today },
            OR: [{ effectiveTo: null }, { effectiveTo: { gte: today } }],
          },
          select: {
            employeeId: true,
            skill: true,
            proficiency: true,
            proficiencyRank: true,
            verificationStatus: true,
          },
        })
      : [];
    const best = new Map<string, { rank: number; verified: boolean }>();
    for (const h of held) {
      const rank = effectiveRank(scale, h);
      const key = `${h.employeeId}:${h.skill}`;
      const current = best.get(key);
      if (!current || rank > current.rank) {
        best.set(key, { rank, verified: h.verificationStatus === 'VERIFIED' });
      }
    }
    return people.map((person) => {
      const applicable = requirements.filter(
        (r) =>
          (r.targetType === 'EMPLOYEE_LEVEL' &&
            r.targetId === person.employeeLevelId) ||
          (r.targetType === 'JOB_TITLE' &&
            r.targetId === person.designationId) ||
          (r.targetType === 'WORK_PROFILE' &&
            (profilesOf.get(person.id) ?? []).includes(r.targetId)),
      );
      // Where two requirements ask for the same skill, the stricter one governs.
      const bySkill = new Map<string, (typeof applicable)[number]>();
      for (const r of applicable) {
        const seen = bySkill.get(r.skillId);
        if (
          !seen ||
          r.minRank > seen.minRank ||
          (r.minRank === seen.minRank && r.isMandatory && !seen.isMandatory)
        ) {
          bySkill.set(r.skillId, r);
        }
      }
      const cells = [...bySkill.values()]
        .map((r) => {
          const heldRow = best.get(`${person.id}:${r.definition.key}`) ?? null;
          const result = evaluateGap({
            minRank: r.minRank,
            isMandatory: r.isMandatory,
            graceDays: r.graceDays,
            requirementStart: r.createdAt,
            hireDate: person.hireDate,
            today,
            held: heldRow,
          });
          return {
            requirementId: r.id,
            skillId: r.skillId,
            skillName: r.definition.name,
            isMandatory: r.isMandatory,
            minRank: r.minRank,
            minLabel: levelFor(scale, r.minRank)?.label ?? String(r.minRank),
            heldRank: heldRow?.rank ?? null,
            heldLabel: heldRow
              ? (levelFor(scale, heldRow.rank)?.label ?? String(heldRow.rank))
              : '',
            verified: heldRow ? heldRow.verified : null,
            status: result.status,
            gap: result.gap,
            graceEndsOn: result.graceEndsOn,
          };
        })
        .sort((a, b) => a.skillName.localeCompare(b.skillName));
      const count = (s: GapStatus) =>
        cells.filter((c) => c.status === s).length;
      return {
        employeeId: person.id,
        name: `${person.firstName} ${person.lastName}`.trim(),
        requirements: cells,
        summary: {
          met: count('MET'),
          below: count('BELOW'),
          missing: count('MISSING'),
          unavailable: count('UNAVAILABLE'),
        },
      };
    });
  }

  private async assertTarget(
    tenantId: string,
    type: RequirementTargetType,
    id: string,
  ): Promise<string> {
    const found =
      type === 'EMPLOYEE_LEVEL'
        ? await this.prisma.employeeLevel.findFirst({
            where: { id, tenantId },
            select: { name: true },
          })
        : type === 'JOB_TITLE'
          ? await this.prisma.designation.findFirst({
              where: { id, tenantId },
              select: { name: true },
            })
          : await this.prisma.workProfile.findFirst({
              where: { id, tenantId },
              select: { name: true },
            });
    if (!found) {
      fieldProblem(
        'SKILL_REQUIREMENT_UNKNOWN_TARGET',
        'That level, job title or work profile does not exist.',
        'targetId',
      );
    }
    return found.name;
  }

  private async targetNames(
    tenantId: string,
    rows: Array<{ targetType: string; targetId: string }>,
  ) {
    const ids = (type: string) => [
      ...new Set(
        rows.filter((r) => r.targetType === type).map((r) => r.targetId),
      ),
    ];
    const [levels, titles, profiles] = await Promise.all([
      this.prisma.employeeLevel.findMany({
        where: { tenantId, id: { in: ids('EMPLOYEE_LEVEL') } },
        select: { id: true, name: true },
      }),
      this.prisma.designation.findMany({
        where: { tenantId, id: { in: ids('JOB_TITLE') } },
        select: { id: true, name: true },
      }),
      this.prisma.workProfile.findMany({
        where: { tenantId, id: { in: ids('WORK_PROFILE') } },
        select: { id: true, name: true },
      }),
    ]);
    const names = new Map<string, string>();
    for (const l of levels) names.set(`EMPLOYEE_LEVEL:${l.id}`, l.name);
    for (const t of titles) names.set(`JOB_TITLE:${t.id}`, t.name);
    for (const p of profiles) names.set(`WORK_PROFILE:${p.id}`, p.name);
    return names;
  }

  private async find(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.skillRequirement.findFirst({
      where: { id, tenantId: user.tenantId },
      select: SELECT,
    });
    if (!row) throw new NotFoundException('Requirement not found.');
    return row;
  }
}
