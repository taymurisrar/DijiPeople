import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type {
  CreateSkillDefinitionDto,
  ListSkillDefinitionsDto,
  MapLegacySkillDto,
  SetProficiencyScaleDto,
  UpdateSkillDefinitionDto,
} from './dto/skills.dto';
import { readScale, scaleProblems, type ScaleLevel } from './skill-scale';
import { normaliseSkill } from './work-planning-math';

/*
 * DP-MASTER WP-12.S1. The tenant's skill catalogue, its proficiency scale and the audited,
 * reversible mapping of legacy free-text skill rows onto catalogue definitions.
 *
 * The catalogue is not sensitive (what skills exist); what a person holds is, and stays
 * behind employees.read/update and EMPLOYEES scope in EmployeeSkillsService. Definitions
 * are archived, never deleted: held skills keep pointing at them. Every write is audited
 * with before and after, inside the same transaction.
 */
const AUDIT = {
  CREATED: 'SKILL_DEFINITION_CREATED',
  UPDATED: 'SKILL_DEFINITION_UPDATED',
  ARCHIVED: 'SKILL_DEFINITION_ARCHIVED',
  RESTORED: 'SKILL_DEFINITION_RESTORED',
  SCALE: 'SKILL_PROFICIENCY_SCALE_SET',
  MAPPED: 'SKILL_LEGACY_MAPPED',
  MAPPING_REVERSED: 'SKILL_LEGACY_MAPPING_REVERSED',
} as const;

const SELECT = {
  id: true,
  key: true,
  name: true,
  category: true,
  description: true,
  isArchived: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.SkillDefinitionSelect;
type Row = Prisma.SkillDefinitionGetPayload<{ select: typeof SELECT }>;

export const SKILLS_MANAGE_KEY = 'skills.manage';
export const canManageSkills = (user: AuthenticatedUser) =>
  user.permissionKeys.includes(SKILLS_MANAGE_KEY);

function present(row: Row, heldCount?: number) {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    category: row.category,
    description: row.description,
    isArchived: row.isArchived,
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
    ...(heldCount === undefined ? {} : { heldCount }),
  };
}

function fieldProblem(code: string, message: string, field: string): never {
  throw new BadRequestException({
    code,
    message,
    fieldErrors: [{ field, message }],
  });
}

@Injectable()
export class SkillsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** The tenant's scale, or the five-level default when it never set one. */
  async scaleFor(
    tenantId: string,
    client: PrismaService | Prisma.TransactionClient = this.prisma,
  ): Promise<ScaleLevel[]> {
    const row = await client.skillProficiencyScale.findFirst({
      where: { tenantId },
      select: { levels: true },
    });
    return row ? readScale(row.levels) : readScale(null);
  }

  async list(user: AuthenticatedUser, query: ListSkillDefinitionsDto) {
    const manage = canManageSkills(user);
    const rows = await this.prisma.skillDefinition.findMany({
      where: {
        tenantId: user.tenantId,
        ...(query.includeArchived && manage ? {} : { isArchived: false }),
        ...(query.category ? { category: query.category } : {}),
      },
      select: SELECT,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: 1000,
    });
    // How many held rows point at each definition is administrative information.
    let counts = new Map<string, number>();
    if (manage && rows.length) {
      const grouped = await this.prisma.employeeSkill.groupBy({
        by: ['skillId'],
        where: {
          tenantId: user.tenantId,
          skillId: { in: rows.map((r) => r.id) },
        },
        _count: { _all: true },
      });
      counts = new Map(
        grouped.map((g) => [g.skillId as string, g._count._all]),
      );
    }
    return {
      skills: rows.map((r) =>
        present(r, manage ? (counts.get(r.id) ?? 0) : undefined),
      ),
      canManage: manage,
    };
  }

  async create(user: AuthenticatedUser, dto: CreateSkillDefinitionDto) {
    const key = normaliseSkill(dto.name);
    if (!key) {
      fieldProblem(
        'SKILL_NAME_INVALID',
        'The skill name is empty or too long.',
        'name',
      );
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const created = await tx.skillDefinition.create({
          data: {
            tenantId: user.tenantId,
            key,
            name: dto.name.trim(),
            category: dto.category || null,
            description: dto.description || null,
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
            entityType: 'SkillDefinition',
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
          code: 'SKILL_DEFINITION_DUPLICATE',
          message: 'The catalogue already has a skill with that name.',
          fieldErrors: [
            { field: 'name', message: 'A skill with that name exists.' },
          ],
        });
      }
      throw error;
    }
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateSkillDefinitionDto,
  ) {
    const row = await this.find(user, id);
    // Renaming changes the display name only; the key held skills match on never moves.
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.skillDefinition.updateMany({
        where: { id, tenantId: user.tenantId },
        data: {
          ...(dto.name ? { name: dto.name } : {}),
          ...(dto.category !== undefined
            ? { category: dto.category || null }
            : {}),
          ...(dto.description !== undefined
            ? { description: dto.description || null }
            : {}),
          updatedById: user.userId,
        },
      });
      if (updated.count !== 1) throw new NotFoundException('Skill not found.');
      const after = await tx.skillDefinition.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.UPDATED,
          entityType: 'SkillDefinition',
          entityId: id,
          beforeSnapshot: present(row),
          afterSnapshot: present(after),
        },
        tx,
      );
      return { skill: present(after) };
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
    const row = await this.find(user, id);
    if (row.isArchived === archived) {
      throw new ConflictException({
        code: archived ? 'SKILL_ALREADY_ARCHIVED' : 'SKILL_NOT_ARCHIVED',
        message: archived
          ? 'The skill is already archived.'
          : 'The skill is not archived.',
      });
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.skillDefinition.updateMany({
        where: { id, tenantId: user.tenantId },
        data: {
          isArchived: archived,
          archivedAt: archived ? new Date() : null,
          updatedById: user.userId,
        },
      });
      const after = await tx.skillDefinition.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: archived ? AUDIT.ARCHIVED : AUDIT.RESTORED,
          entityType: 'SkillDefinition',
          entityId: id,
          beforeSnapshot: present(row),
          afterSnapshot: present(after),
        },
        tx,
      );
      return { skill: present(after) };
    });
  }

  async getScale(user: AuthenticatedUser) {
    const row = await this.prisma.skillProficiencyScale.findFirst({
      where: { tenantId: user.tenantId },
      select: { levels: true },
    });
    return {
      levels: row ? readScale(row.levels) : readScale(null),
      isDefault: !row,
    };
  }

  async setScale(user: AuthenticatedUser, dto: SetProficiencyScaleDto) {
    const levels: ScaleLevel[] = dto.levels.map((l) => ({
      rank: l.rank,
      label: l.label.trim(),
      mapsTo: l.mapsTo,
    }));
    const problems = scaleProblems(levels);
    if (problems.length) {
      throw new BadRequestException({
        code: 'SKILL_SCALE_INVALID',
        message: 'The proficiency scale is not valid.',
        fieldErrors: problems,
      });
    }
    return this.prisma.$transaction(async (tx) => {
      const before = await this.scaleFor(user.tenantId, tx);
      const inUse = await tx.employeeSkill.count({
        where: {
          tenantId: user.tenantId,
          proficiencyRank: { gt: levels.length },
        },
      });
      if (inUse > 0) {
        throw new ConflictException({
          code: 'SKILL_SCALE_LEVEL_IN_USE',
          message:
            'Held skills are recorded at a level this scale would remove. Re-grade them first.',
          fieldErrors: [
            {
              field: 'levels',
              message: `${inUse} held skill(s) use a higher level.`,
            },
          ],
        });
      }
      await tx.skillProficiencyScale.upsert({
        where: { tenantId: user.tenantId },
        create: {
          tenantId: user.tenantId,
          levels: levels as unknown as Prisma.InputJsonValue,
          updatedById: user.userId,
        },
        update: {
          levels: levels as unknown as Prisma.InputJsonValue,
          updatedById: user.userId,
        },
      });
      // A level that now maps to another legacy value carries its held rows with it.
      for (const level of levels) {
        await tx.employeeSkill.updateMany({
          where: {
            tenantId: user.tenantId,
            proficiencyRank: level.rank,
            NOT: { proficiency: level.mapsTo },
          },
          data: { proficiency: level.mapsTo },
        });
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.SCALE,
          entityType: 'SkillProficiencyScale',
          entityId: user.tenantId,
          beforeSnapshot: { levels: before },
          afterSnapshot: { levels },
        },
        tx,
      );
      return { levels, isDefault: false };
    });
  }

  /** Free-text skill keys no definition covers yet, with how many held rows use each. */
  async legacyUnmapped(user: AuthenticatedUser) {
    const grouped = await this.prisma.employeeSkill.groupBy({
      by: ['skill'],
      where: { tenantId: user.tenantId, skillId: null },
      _count: { _all: true },
      orderBy: { skill: 'asc' },
      take: 500,
    });
    const batches = await this.prisma.skillMappingBatch.findMany({
      where: { tenantId: user.tenantId, reversedAt: null },
      select: {
        id: true,
        legacyKey: true,
        createdAt: true,
        previous: true,
        definition: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return {
      unmapped: grouped.map((g) => ({
        legacyKey: g.skill,
        count: g._count._all,
      })),
      batches: batches.map((b) => ({
        id: b.id,
        legacyKey: b.legacyKey,
        skillId: b.definition.id,
        skillName: b.definition.name,
        rows: Array.isArray(b.previous) ? b.previous.length : 0,
        createdAt: b.createdAt.toISOString(),
      })),
    };
  }

  async mapLegacy(user: AuthenticatedUser, dto: MapLegacySkillDto) {
    const legacyKey = normaliseSkill(dto.legacyKey);
    if (!legacyKey) {
      fieldProblem(
        'SKILL_LEGACY_KEY_INVALID',
        'The legacy skill is empty or too long.',
        'legacyKey',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const definition = await tx.skillDefinition.findFirst({
        where: { id: dto.skillId, tenantId: user.tenantId },
        select: { id: true, key: true, name: true, isArchived: true },
      });
      if (!definition) throw new NotFoundException('Skill not found.');
      if (definition.isArchived) {
        throw new ConflictException({
          code: 'SKILL_ARCHIVED',
          message: 'An archived skill cannot receive mapped rows.',
        });
      }
      const rows = await tx.employeeSkill.findMany({
        where: { tenantId: user.tenantId, skill: legacyKey, skillId: null },
        select: {
          id: true,
          employeeId: true,
          skill: true,
          displayName: true,
          effectiveFrom: true,
        },
      });
      if (rows.length === 0) {
        throw new NotFoundException('No unmapped rows use that skill.');
      }
      if (legacyKey !== definition.key) {
        // Moving rows onto the definition key must not collide with a row the person
        // already holds under it for the same start date.
        const clash = await tx.employeeSkill.count({
          where: {
            tenantId: user.tenantId,
            skill: definition.key,
            OR: rows.map((r) => ({
              employeeId: r.employeeId,
              effectiveFrom: r.effectiveFrom,
            })),
          },
        });
        if (clash > 0) {
          throw new ConflictException({
            code: 'SKILL_MAPPING_COLLISION',
            message:
              'Some people already hold the target skill from the same date. Resolve those first.',
          });
        }
      }
      const previous = rows.map((r) => ({
        id: r.id,
        skill: r.skill,
        displayName: r.displayName,
      }));
      await tx.employeeSkill.updateMany({
        where: { tenantId: user.tenantId, id: { in: rows.map((r) => r.id) } },
        data: {
          skillId: definition.id,
          skill: definition.key,
          displayName: definition.name,
          updatedById: user.userId,
        },
      });
      const batch = await tx.skillMappingBatch.create({
        data: {
          tenantId: user.tenantId,
          skillId: definition.id,
          legacyKey,
          previous: previous as unknown as Prisma.InputJsonValue,
          createdById: user.userId,
        },
        select: { id: true },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.MAPPED,
          entityType: 'SkillMappingBatch',
          entityId: batch.id,
          beforeSnapshot: { legacyKey, rows: previous },
          afterSnapshot: {
            skillId: definition.id,
            skillKey: definition.key,
            rows: previous.length,
          },
        },
        tx,
      );
      return { batchId: batch.id, mapped: rows.length };
    });
  }

  async reverseMapping(user: AuthenticatedUser, batchId: string) {
    return this.prisma.$transaction(async (tx) => {
      const batch = await tx.skillMappingBatch.findFirst({
        where: { id: batchId, tenantId: user.tenantId },
        select: {
          id: true,
          skillId: true,
          legacyKey: true,
          previous: true,
          reversedAt: true,
        },
      });
      if (!batch) throw new NotFoundException('Mapping not found.');
      if (batch.reversedAt) {
        throw new ConflictException({
          code: 'SKILL_MAPPING_ALREADY_REVERSED',
          message: 'That mapping was already reversed.',
        });
      }
      const previous = (batch.previous ?? []) as Array<{
        id: string;
        skill: string;
        displayName: string;
      }>;
      let restored = 0;
      for (const p of previous) {
        const r = await tx.employeeSkill.updateMany({
          where: { id: p.id, tenantId: user.tenantId, skillId: batch.skillId },
          data: {
            skillId: null,
            skill: p.skill,
            displayName: p.displayName,
            updatedById: user.userId,
          },
        });
        restored += r.count;
      }
      await tx.skillMappingBatch.updateMany({
        where: { id: batchId, tenantId: user.tenantId },
        data: { reversedAt: new Date(), reversedById: user.userId },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.MAPPING_REVERSED,
          entityType: 'SkillMappingBatch',
          entityId: batchId,
          beforeSnapshot: { skillId: batch.skillId, rows: previous.length },
          afterSnapshot: { legacyKey: batch.legacyKey, restored },
        },
        tx,
      );
      return { restored };
    });
  }

  private async find(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.skillDefinition.findFirst({
      where: { id, tenantId: user.tenantId },
      select: SELECT,
    });
    if (!row) throw new NotFoundException('Skill not found.');
    return row;
  }
}
