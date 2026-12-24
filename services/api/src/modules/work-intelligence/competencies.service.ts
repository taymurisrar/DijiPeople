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
import {
  evaluateCompetencyGap,
  levelProblems,
  normaliseCompetencyKey,
  strictestProfile,
} from './competency-rules';
import type {
  CompetencyLevelDto,
  CreateCompetencyDto,
  CreateProfileDto,
  GapQueryDto,
  ListCompetenciesDto,
  ListProfilesDto,
  PublishLevelsDto,
  UpdateCompetencyDto,
  UpdateProfileDto,
} from './dto/competencies.dto';
import { effectiveRank, levelFor } from './skill-scale';
import { SkillsService } from './skills.service';

/*
 * DP-MASTER WP-11.S4. The competency framework and the rung a role expects of each competency.
 * A competency carries no taxonomy of its own: when it can be evidenced it points at a catalogue
 * skill (WP-12.S1) and the person's held proficiency on that skill is the only input. The gap is
 * a conversation starter, never a rating, and a person with no evidence is "not evidenced", not
 * zero. Descriptors are versioned and immutable; the gap follows the caller's EMPLOYEES read reach.
 */
const AUDIT = {
  CREATED: 'COMPETENCY_CREATED',
  UPDATED: 'COMPETENCY_UPDATED',
  LEVELS_PUBLISHED: 'COMPETENCY_LEVELS_PUBLISHED',
  ARCHIVED: 'COMPETENCY_ARCHIVED',
  RESTORED: 'COMPETENCY_RESTORED',
  PROFILE_CREATED: 'COMPETENCY_PROFILE_CREATED',
  PROFILE_UPDATED: 'COMPETENCY_PROFILE_UPDATED',
  PROFILE_ARCHIVED: 'COMPETENCY_PROFILE_ARCHIVED',
  PROFILE_RESTORED: 'COMPETENCY_PROFILE_RESTORED',
} as const;

export const COMPETENCIES_MANAGE_KEY = 'competencies.manage';
export const canManageCompetencies = (user: AuthenticatedUser) =>
  user.permissionKeys.includes(COMPETENCIES_MANAGE_KEY);

const COMPETENCY_SELECT = {
  id: true,
  key: true,
  name: true,
  description: true,
  skillId: true,
  currentVersion: true,
  isArchived: true,
  archivedAt: true,
  skill: { select: { name: true, key: true, isArchived: true } },
} satisfies Prisma.CompetencySelect;
type CompetencyRow = Prisma.CompetencyGetPayload<{
  select: typeof COMPETENCY_SELECT;
}>;

const PROFILE_SELECT = {
  id: true,
  competencyId: true,
  targetType: true,
  targetId: true,
  requiredRank: true,
  isArchived: true,
  competency: { select: { name: true, isArchived: true } },
} satisfies Prisma.RoleCompetencyProfileSelect;
type ProfileRow = Prisma.RoleCompetencyProfileGetPayload<{
  select: typeof PROFILE_SELECT;
}>;

type LevelView = { rank: number; label: string; descriptor: string };
type Client = PrismaService | Prisma.TransactionClient;

function problem(code: string, message: string, field: string): never {
  throw new BadRequestException({
    code,
    message,
    fieldErrors: [{ field, message }],
  });
}

const sameLevels = (a: readonly LevelView[], b: readonly LevelView[]) =>
  a.length === b.length &&
  a.every(
    (l, i) =>
      l.rank === b[i].rank &&
      l.label === b[i].label &&
      l.descriptor === b[i].descriptor,
  );

const ordered = (levels: readonly CompetencyLevelDto[]): LevelView[] =>
  levels
    .map((l) => ({
      rank: l.rank,
      label: l.label.trim(),
      descriptor: l.descriptor.trim(),
    }))
    .sort((a, b) => a.rank - b.rank);

function presentCompetency(row: CompetencyRow, levels: LevelView[]) {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    description: row.description,
    skillId: row.skillId,
    skillName: row.skill?.name ?? null,
    currentVersion: row.currentVersion,
    isArchived: row.isArchived,
    levels,
  };
}

function presentProfile(row: ProfileRow, targetName?: string) {
  return {
    id: row.id,
    competencyId: row.competencyId,
    competencyName: row.competency.name,
    targetType: row.targetType,
    targetId: row.targetId,
    targetName: targetName ?? null,
    requiredRank: row.requiredRank,
    isArchived: row.isArchived,
  };
}

const dayOnly = (d: Date) => d.toISOString().slice(0, 10);

@Injectable()
export class CompetenciesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly skills: SkillsService,
  ) {}

  /** The descriptors in force for each competency, read in one query for the whole page. */
  private async currentLevels(tenantId: string, versions: Map<string, number>) {
    const out = new Map<string, LevelView[]>();
    if (versions.size === 0) return out;
    const rows = await this.prisma.competencyLevel.findMany({
      where: { tenantId, competencyId: { in: [...versions.keys()] } },
      select: {
        competencyId: true,
        version: true,
        rank: true,
        label: true,
        descriptor: true,
      },
      orderBy: [{ competencyId: 'asc' }, { rank: 'asc' }],
    });
    for (const r of rows) {
      if (r.version !== versions.get(r.competencyId)) continue;
      out.set(r.competencyId, [
        ...(out.get(r.competencyId) ?? []),
        { rank: r.rank, label: r.label, descriptor: r.descriptor },
      ]);
    }
    return out;
  }

  async list(user: AuthenticatedUser, query: ListCompetenciesDto) {
    const rows = await this.prisma.competency.findMany({
      where: {
        tenantId: user.tenantId,
        ...(query.includeArchived && canManageCompetencies(user)
          ? {}
          : { isArchived: false }),
      },
      select: COMPETENCY_SELECT,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: 500,
    });
    const levels = await this.currentLevels(
      user.tenantId,
      new Map(rows.map((r) => [r.id, r.currentVersion])),
    );
    return {
      competencies: rows.map((r) =>
        presentCompetency(r, levels.get(r.id) ?? []),
      ),
      canManage: canManageCompetencies(user),
    };
  }

  async get(user: AuthenticatedUser, id: string) {
    const row = await this.find(user, id);
    const all = await this.prisma.competencyLevel.findMany({
      where: { tenantId: user.tenantId, competencyId: id },
      select: { version: true, rank: true, label: true, descriptor: true },
      orderBy: [{ version: 'desc' }, { rank: 'asc' }],
    });
    const versions = new Map<number, LevelView[]>();
    for (const l of all) {
      versions.set(l.version, [
        ...(versions.get(l.version) ?? []),
        { rank: l.rank, label: l.label, descriptor: l.descriptor },
      ]);
    }
    return {
      competency: presentCompetency(
        row,
        versions.get(row.currentVersion) ?? [],
      ),
      versions: [...versions.entries()].map(([version, levels]) => ({
        version,
        isCurrent: version === row.currentVersion,
        levels,
      })),
    };
  }

  async create(user: AuthenticatedUser, dto: CreateCompetencyDto) {
    const key = normaliseCompetencyKey(dto.name);
    if (!key) {
      problem('COMPETENCY_NAME_INVALID', 'Give it a name.', 'name');
    }
    const levels = ordered(dto.levels);
    const bad = levelProblems(levels);
    if (bad.length) {
      problem('COMPETENCY_LEVELS_INVALID', bad[0], 'levels');
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (dto.skillId) await this.assertSkill(tx, user.tenantId, dto.skillId);
        const created = await tx.competency.create({
          data: {
            tenantId: user.tenantId,
            key,
            name: dto.name,
            description: dto.description ?? null,
            skillId: dto.skillId ?? null,
            currentVersion: 1,
            createdById: user.userId,
            updatedById: user.userId,
          },
          select: COMPETENCY_SELECT,
        });
        await tx.competencyLevel.createMany({
          data: levels.map((l) => ({
            tenantId: user.tenantId,
            competencyId: created.id,
            version: 1,
            rank: l.rank,
            label: l.label,
            descriptor: l.descriptor,
            createdById: user.userId,
          })),
        });
        const view = presentCompetency(created, levels);
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.CREATED,
            entityType: 'Competency',
            entityId: created.id,
            beforeSnapshot: null,
            afterSnapshot: view,
          },
          tx,
        );
        return { competency: view };
      });
    } catch (error) {
      this.rethrowDuplicate(error, 'COMPETENCY_KEY_TAKEN', 'name');
      throw error;
    }
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateCompetencyDto) {
    const before = await this.find(user, id);
    this.assertOpen(before);
    return this.prisma.$transaction(async (tx) => {
      if (dto.skillId) await this.assertSkill(tx, user.tenantId, dto.skillId);
      const written = await tx.competency.updateMany({
        where: { id, tenantId: user.tenantId },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description }
            : {}),
          ...(dto.skillId !== undefined ? { skillId: dto.skillId } : {}),
          updatedById: user.userId,
        },
      });
      if (written.count !== 1) throw new NotFoundException('Not found.');
      const after = await tx.competency.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: COMPETENCY_SELECT,
      });
      const levels = await this.levelsOf(tx, user.tenantId, after);
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.UPDATED,
          entityType: 'Competency',
          entityId: id,
          beforeSnapshot: presentCompetency(before, levels),
          afterSnapshot: presentCompetency(after, levels),
        },
        tx,
      );
      return { competency: presentCompetency(after, levels) };
    });
  }

  /**
   * Publish a new descriptor version. The earlier version is untouched; it stays readable so a
   * past conversation can be read against the words used then.
   */
  async publishLevels(
    user: AuthenticatedUser,
    id: string,
    dto: PublishLevelsDto,
  ) {
    const levels = ordered(dto.levels);
    const bad = levelProblems(levels);
    if (bad.length) {
      problem('COMPETENCY_LEVELS_INVALID', bad[0], 'levels');
    }
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.competency.findFirst({
        where: { id, tenantId: user.tenantId },
        select: COMPETENCY_SELECT,
      });
      if (!row) throw new NotFoundException('Competency not found.');
      this.assertOpen(row);
      const current = await this.levelsOf(tx, user.tenantId, row);
      if (sameLevels(current, levels)) {
        throw new ConflictException({
          code: 'COMPETENCY_LEVELS_UNCHANGED',
          message: 'Those descriptors are already the current version.',
        });
      }
      const top = levels[levels.length - 1].rank;
      const stranded = await tx.roleCompetencyProfile.count({
        where: {
          tenantId: user.tenantId,
          competencyId: id,
          isArchived: false,
          requiredRank: { gt: top },
        },
      });
      if (stranded > 0) {
        throw new ConflictException({
          code: 'COMPETENCY_LEVELS_PROFILE_CONFLICT',
          message: `A role profile expects a level above ${top}. Change it first.`,
        });
      }
      const version = row.currentVersion + 1;
      const moved = await tx.competency.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          currentVersion: row.currentVersion,
        },
        data: { currentVersion: version, updatedById: user.userId },
      });
      if (moved.count !== 1) {
        throw new ConflictException({
          code: 'COMPETENCY_LEVELS_UNCHANGED',
          message: 'Someone published a newer version first. Reload and retry.',
        });
      }
      await tx.competencyLevel.createMany({
        data: levels.map((l) => ({
          tenantId: user.tenantId,
          competencyId: id,
          version,
          rank: l.rank,
          label: l.label,
          descriptor: l.descriptor,
          createdById: user.userId,
        })),
      });
      const after = {
        ...presentCompetency(row, levels),
        currentVersion: version,
      };
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.LEVELS_PUBLISHED,
          entityType: 'Competency',
          entityId: id,
          beforeSnapshot: presentCompetency(row, current),
          afterSnapshot: after,
        },
        tx,
      );
      return { competency: after };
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
    const before = await this.find(user, id);
    if (before.isArchived === archived) {
      throw new ConflictException({
        code: 'COMPETENCY_STATE',
        message: archived
          ? 'The competency is already archived.'
          : 'The competency is not archived.',
      });
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.competency.updateMany({
        where: { id, tenantId: user.tenantId },
        data: {
          isArchived: archived,
          archivedAt: archived ? new Date() : null,
          updatedById: user.userId,
        },
      });
      const after = await tx.competency.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: COMPETENCY_SELECT,
      });
      const levels = await this.levelsOf(tx, user.tenantId, after);
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: archived ? AUDIT.ARCHIVED : AUDIT.RESTORED,
          entityType: 'Competency',
          entityId: id,
          beforeSnapshot: presentCompetency(before, levels),
          afterSnapshot: presentCompetency(after, levels),
        },
        tx,
      );
      return { competency: presentCompetency(after, levels) };
    });
  }

  async listProfiles(user: AuthenticatedUser, query: ListProfilesDto) {
    const rows = await this.prisma.roleCompetencyProfile.findMany({
      where: {
        tenantId: user.tenantId,
        ...(query.includeArchived && canManageCompetencies(user)
          ? {}
          : { isArchived: false }),
        ...(query.targetType ? { targetType: query.targetType } : {}),
        ...(query.targetId ? { targetId: query.targetId } : {}),
        ...(query.competencyId ? { competencyId: query.competencyId } : {}),
      },
      select: PROFILE_SELECT,
      orderBy: [{ targetType: 'asc' }, { targetId: 'asc' }, { id: 'asc' }],
      take: 1000,
    });
    const names = await this.targetNames(user.tenantId, rows);
    return {
      profiles: rows.map((r) =>
        presentProfile(r, names.get(`${r.targetType}:${r.targetId}`)),
      ),
      canManage: canManageCompetencies(user),
    };
  }

  async createProfile(user: AuthenticatedUser, dto: CreateProfileDto) {
    const targetName = await this.assertTarget(
      user.tenantId,
      dto.targetType,
      dto.targetId,
    );
    try {
      return await this.prisma.$transaction(async (tx) => {
        const competency = await tx.competency.findFirst({
          where: { id: dto.competencyId, tenantId: user.tenantId },
          select: COMPETENCY_SELECT,
        });
        if (!competency) {
          problem(
            'COMPETENCY_PROFILE_UNKNOWN_COMPETENCY',
            'That competency does not exist.',
            'competencyId',
          );
        }
        if (competency.isArchived) {
          problem(
            'COMPETENCY_ARCHIVED',
            'That competency is archived.',
            'competencyId',
          );
        }
        await this.assertRank(tx, user.tenantId, competency, dto.requiredRank);
        const created = await tx.roleCompetencyProfile.create({
          data: {
            tenantId: user.tenantId,
            competencyId: dto.competencyId,
            targetType: dto.targetType,
            targetId: dto.targetId,
            requiredRank: dto.requiredRank,
            createdById: user.userId,
            updatedById: user.userId,
          },
          select: PROFILE_SELECT,
        });
        const view = presentProfile(created, targetName);
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.PROFILE_CREATED,
            entityType: 'RoleCompetencyProfile',
            entityId: created.id,
            beforeSnapshot: null,
            afterSnapshot: view,
          },
          tx,
        );
        return { profile: view };
      });
    } catch (error) {
      this.rethrowDuplicate(
        error,
        'COMPETENCY_PROFILE_DUPLICATE',
        'competencyId',
      );
      throw error;
    }
  }

  async updateProfile(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateProfileDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.findProfile(tx, user, id);
      const competency = await tx.competency.findFirstOrThrow({
        where: { id: before.competencyId, tenantId: user.tenantId },
        select: COMPETENCY_SELECT,
      });
      await this.assertRank(tx, user.tenantId, competency, dto.requiredRank);
      await tx.roleCompetencyProfile.updateMany({
        where: { id, tenantId: user.tenantId },
        data: { requiredRank: dto.requiredRank, updatedById: user.userId },
      });
      const after = await this.findProfile(tx, user, id);
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.PROFILE_UPDATED,
          entityType: 'RoleCompetencyProfile',
          entityId: id,
          beforeSnapshot: presentProfile(before),
          afterSnapshot: presentProfile(after),
        },
        tx,
      );
      return { profile: presentProfile(after) };
    });
  }

  archiveProfile(user: AuthenticatedUser, id: string) {
    return this.setProfileArchived(user, id, true);
  }

  restoreProfile(user: AuthenticatedUser, id: string) {
    return this.setProfileArchived(user, id, false);
  }

  private async setProfileArchived(
    user: AuthenticatedUser,
    id: string,
    archived: boolean,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.findProfile(tx, user, id);
      if (before.isArchived === archived) {
        throw new ConflictException({
          code: 'COMPETENCY_PROFILE_STATE',
          message: archived
            ? 'The profile is already archived.'
            : 'The profile is not archived.',
        });
      }
      await tx.roleCompetencyProfile.updateMany({
        where: { id, tenantId: user.tenantId },
        data: {
          isArchived: archived,
          archivedAt: archived ? new Date() : null,
          updatedById: user.userId,
        },
      });
      const after = await this.findProfile(tx, user, id);
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: archived ? AUDIT.PROFILE_ARCHIVED : AUDIT.PROFILE_RESTORED,
          entityType: 'RoleCompetencyProfile',
          entityId: id,
          beforeSnapshot: presentProfile(before),
          afterSnapshot: presentProfile(after),
        },
        tx,
      );
      return { profile: presentProfile(after) };
    });
  }

  /**
   * One person's competency picture against what their role expects. The person is the caller's
   * own record, or someone inside the caller's EMPLOYEES read reach; anyone else is not found.
   * Every row is an input to a conversation: a status and a number of rungs, never a score.
   */
  async gap(user: AuthenticatedUser, query: GapQueryDto, now = new Date()) {
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    const own = !query.employeeId;
    const person = await this.prisma.employee.findFirst({
      where: {
        tenantId: user.tenantId,
        isDeleted: false,
        ...(own
          ? { userId: user.userId }
          : scope === null
            ? { id: '00000000-0000-0000-0000-000000000000' }
            : { AND: [{ id: query.employeeId }, scope] }),
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        employeeLevelId: true,
      },
    });
    if (!person) throw new NotFoundException('Employee not found.');
    const today = new Date(`${dayOnly(now)}T00:00:00.000Z`);
    const assignments =
      await this.prisma.employeeWorkProfileAssignment.findMany({
        where: {
          tenantId: user.tenantId,
          employeeId: person.id,
          effectiveFrom: { lte: today },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: today } }],
        },
        select: { profileId: true },
      });
    const profileIds = assignments.map((a) => a.profileId);
    const targets: Prisma.RoleCompetencyProfileWhereInput[] = [
      ...(person.employeeLevelId
        ? [
            {
              targetType: 'EMPLOYEE_LEVEL' as const,
              targetId: person.employeeLevelId,
            },
          ]
        : []),
      ...(profileIds.length
        ? [
            {
              targetType: 'WORK_PROFILE' as const,
              targetId: { in: profileIds },
            },
          ]
        : []),
    ];
    const scale = await this.skills.scaleFor(user.tenantId);
    const profiles = targets.length
      ? await this.prisma.roleCompetencyProfile.findMany({
          where: {
            tenantId: user.tenantId,
            isArchived: false,
            competency: { isArchived: false },
            OR: targets,
          },
          select: {
            id: true,
            competencyId: true,
            targetType: true,
            requiredRank: true,
            competency: {
              select: {
                name: true,
                currentVersion: true,
                skill: { select: { key: true, name: true } },
              },
            },
          },
          orderBy: [{ id: 'asc' }],
        })
      : [];
    const skillKeys = [
      ...new Set(profiles.map((p) => p.competency.skill?.key).filter(Boolean)),
    ] as string[];
    const held = skillKeys.length
      ? await this.prisma.employeeSkill.findMany({
          where: {
            tenantId: user.tenantId,
            employeeId: person.id,
            skill: { in: skillKeys },
            verificationStatus: { not: 'REVOKED' },
            effectiveFrom: { lte: today },
            OR: [{ effectiveTo: null }, { effectiveTo: { gte: today } }],
          },
          select: {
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
      const current = best.get(h.skill);
      if (!current || rank > current.rank) {
        best.set(h.skill, {
          rank,
          verified: h.verificationStatus === 'VERIFIED',
        });
      }
    }
    const byCompetency = new Map<string, typeof profiles>();
    for (const p of profiles) {
      byCompetency.set(p.competencyId, [
        ...(byCompetency.get(p.competencyId) ?? []),
        p,
      ]);
    }
    const levels = await this.currentLevels(
      user.tenantId,
      new Map(
        profiles.map((p) => [p.competencyId, p.competency.currentVersion]),
      ),
    );
    const rows = [...byCompetency.entries()]
      .map(([competencyId, group]) => {
        const governing = strictestProfile(group);
        if (!governing) return null;
        const skill = governing.competency.skill;
        const heldRow = skill ? (best.get(skill.key) ?? null) : null;
        const result = evaluateCompetencyGap(governing.requiredRank, heldRow);
        const rung = (levels.get(competencyId) ?? []).find(
          (l) => l.rank === governing.requiredRank,
        );
        return {
          competencyId,
          competencyName: governing.competency.name,
          source: governing.targetType,
          requiredRank: governing.requiredRank,
          requiredLabel: rung?.label ?? String(governing.requiredRank),
          requiredDescriptor: rung?.descriptor ?? '',
          skillName: skill?.name ?? null,
          heldRank: heldRow?.rank ?? null,
          heldLabel: heldRow
            ? (levelFor(scale, heldRow.rank)?.label ?? String(heldRow.rank))
            : null,
          verified: heldRow ? heldRow.verified : null,
          status: result.status,
          gap: result.gap,
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null)
      .sort((a, b) => a.competencyName.localeCompare(b.competencyName));
    const count = (s: string) => rows.filter((r) => r.status === s).length;
    return {
      employee: {
        id: person.id,
        name: `${person.firstName} ${person.lastName}`.trim(),
        isSelf: own,
      },
      rows,
      summary: {
        met: count('MET'),
        below: count('BELOW'),
        notEvidenced: count('NOT_EVIDENCED'),
      },
    };
  }

  private async levelsOf(
    client: Client,
    tenantId: string,
    row: { id: string; currentVersion: number },
  ): Promise<LevelView[]> {
    return client.competencyLevel.findMany({
      where: { tenantId, competencyId: row.id, version: row.currentVersion },
      select: { rank: true, label: true, descriptor: true },
      orderBy: { rank: 'asc' },
    });
  }

  private assertOpen(row: { isArchived: boolean }) {
    if (row.isArchived) {
      throw new ConflictException({
        code: 'COMPETENCY_ARCHIVED',
        message: 'The competency is archived. Restore it first.',
      });
    }
  }

  private async assertSkill(
    tx: Prisma.TransactionClient,
    tenantId: string,
    skillId: string,
  ) {
    const skill = await tx.skillDefinition.findFirst({
      where: { id: skillId, tenantId },
      select: { isArchived: true },
    });
    if (!skill) {
      problem(
        'COMPETENCY_UNKNOWN_SKILL',
        'That skill is not in the catalogue.',
        'skillId',
      );
    }
    if (skill.isArchived) {
      problem(
        'COMPETENCY_ARCHIVED_SKILL',
        'That skill is archived.',
        'skillId',
      );
    }
  }

  private async assertRank(
    tx: Prisma.TransactionClient,
    tenantId: string,
    competency: CompetencyRow,
    rank: number,
  ) {
    const levels = await this.levelsOf(tx, tenantId, competency);
    if (!levels.some((l) => l.rank === rank)) {
      problem(
        'COMPETENCY_PROFILE_RANK_UNKNOWN',
        'That level is not one of the competency levels.',
        'requiredRank',
      );
    }
  }

  private async assertTarget(
    tenantId: string,
    type: 'EMPLOYEE_LEVEL' | 'WORK_PROFILE',
    id: string,
  ): Promise<string> {
    const found =
      type === 'EMPLOYEE_LEVEL'
        ? await this.prisma.employeeLevel.findFirst({
            where: { id, tenantId },
            select: { name: true },
          })
        : await this.prisma.workProfile.findFirst({
            where: { id, tenantId },
            select: { name: true },
          });
    if (!found) {
      problem(
        'COMPETENCY_PROFILE_UNKNOWN_TARGET',
        'That level or work profile does not exist.',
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
    const [levels, profiles] = await Promise.all([
      this.prisma.employeeLevel.findMany({
        where: { tenantId, id: { in: ids('EMPLOYEE_LEVEL') } },
        select: { id: true, name: true },
      }),
      this.prisma.workProfile.findMany({
        where: { tenantId, id: { in: ids('WORK_PROFILE') } },
        select: { id: true, name: true },
      }),
    ]);
    const names = new Map<string, string>();
    for (const l of levels) names.set(`EMPLOYEE_LEVEL:${l.id}`, l.name);
    for (const p of profiles) names.set(`WORK_PROFILE:${p.id}`, p.name);
    return names;
  }

  private rethrowDuplicate(error: unknown, code: string, field: string) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw new ConflictException({
        code,
        message:
          code === 'COMPETENCY_KEY_TAKEN'
            ? 'A competency with that name already exists.'
            : 'That role already has this competency.',
        fieldErrors: [{ field, message: 'Already exists.' }],
      });
    }
  }

  private async find(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.competency.findFirst({
      where: { id, tenantId: user.tenantId },
      select: COMPETENCY_SELECT,
    });
    if (!row) throw new NotFoundException('Competency not found.');
    return row;
  }

  private async findProfile(
    client: Client,
    user: AuthenticatedUser,
    id: string,
  ) {
    const row = await client.roleCompetencyProfile.findFirst({
      where: { id, tenantId: user.tenantId },
      select: PROFILE_SELECT,
    });
    if (!row) throw new NotFoundException('Profile not found.');
    return row;
  }
}
