import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type {
  CreateTrainingRuleDto,
  ListTrainingRulesDto,
  UpdateTrainingRuleDto,
} from './dto/training-assignments.dto';
import { fromDateColumn, isRealDay, toDateColumn } from './training-dates';

/*
 * DP-MASTER WP-12.S4. Auto-assignment rules: "assign this course to these roles or levels,
 * with this many days to finish". A rule is archived (isActive false), never deleted, because
 * the assignments it made keep pointing at it. A rule with no role and no level is rejected:
 * "everyone" is an explicit act made with the assign dialog, not an accident of an empty rule.
 */
const AUDIT = {
  CREATED: 'TRAINING_RULE_CREATED',
  UPDATED: 'TRAINING_RULE_UPDATED',
  ARCHIVED: 'TRAINING_RULE_ARCHIVED',
  RESTORED: 'TRAINING_RULE_RESTORED',
} as const;

const RULE_SELECT = {
  id: true,
  courseId: true,
  name: true,
  roleKeys: true,
  levelIds: true,
  onlyJoinersFrom: true,
  dueInDays: true,
  isMandatory: true,
  countsAsWorkTime: true,
  requiresApproval: true,
  isActive: true,
  course: { select: { key: true } },
  _count: { select: { assignments: true } },
} satisfies Prisma.TrainingAssignmentRuleSelect;
type RuleRow = Prisma.TrainingAssignmentRuleGetPayload<{
  select: typeof RULE_SELECT;
}>;

const present = (r: RuleRow) => ({
  id: r.id,
  courseId: r.courseId,
  courseKey: r.course.key,
  name: r.name,
  roleKeys: r.roleKeys,
  levelIds: r.levelIds,
  onlyJoinersFrom: fromDateColumn(r.onlyJoinersFrom),
  dueInDays: r.dueInDays,
  isMandatory: r.isMandatory,
  countsAsWorkTime: r.countsAsWorkTime,
  requiresApproval: r.requiresApproval,
  isActive: r.isActive,
  assignmentCount: r._count.assignments,
});

@Injectable()
export class TrainingRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(user: AuthenticatedUser, query: ListTrainingRulesDto) {
    const rows = await this.prisma.trainingAssignmentRule.findMany({
      where: {
        tenantId: user.tenantId,
        ...(query.includeInactive ? {} : { isActive: true }),
      },
      select: RULE_SELECT,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    return { items: rows.map(present) };
  }

  async create(user: AuthenticatedUser, dto: CreateTrainingRuleDto) {
    const roleKeys = dto.roleKeys ?? [];
    const levelIds = dto.levelIds ?? [];
    if (!roleKeys.length && !levelIds.length) {
      throw new BadRequestException({
        code: 'TRAINING_RULE_NEEDS_AUDIENCE',
        message: 'Choose at least one role or level.',
        fieldErrors: { roleKeys: ['Choose at least one role or level.'] },
      });
    }
    if (dto.onlyJoinersFrom && !isRealDay(dto.onlyJoinersFrom)) {
      throw new BadRequestException({
        code: 'TRAINING_INVALID_DATE',
        message: 'The joiner date is not a calendar date.',
        fieldErrors: { onlyJoinersFrom: ['Not a calendar date.'] },
      });
    }
    const course = await this.prisma.trainingCourse.findFirst({
      where: { id: dto.courseId, tenantId: user.tenantId, isArchived: false },
      select: { id: true },
    });
    if (!course) throw new NotFoundException('Course not found.');
    await this.assertLevels(user.tenantId, levelIds);
    const countsAsWorkTime = dto.countsAsWorkTime ?? false;
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.trainingAssignmentRule.create({
        data: {
          tenantId: user.tenantId,
          courseId: course.id,
          name: dto.name,
          roleKeys,
          levelIds,
          onlyJoinersFrom: dto.onlyJoinersFrom
            ? toDateColumn(dto.onlyJoinersFrom)
            : null,
          dueInDays: dto.dueInDays ?? 30,
          isMandatory: dto.isMandatory ?? true,
          countsAsWorkTime,
          requiresApproval: (dto.requiresApproval ?? false) || countsAsWorkTime,
          createdById: user.userId,
          updatedById: user.userId,
        },
        select: RULE_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.CREATED,
          entityType: 'TrainingAssignmentRule',
          entityId: created.id,
          afterSnapshot: present(created),
        },
        tx,
      );
      return present(created);
    });
  }

  async find(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.trainingAssignmentRule.findFirst({
      where: { id, tenantId: user.tenantId },
      select: RULE_SELECT,
    });
    if (!row) throw new NotFoundException('Rule not found.');
    return row;
  }

  private async assertLevels(tenantId: string, levelIds: string[]) {
    if (!levelIds.length) return;
    const found = await this.prisma.employeeLevel.count({
      where: { tenantId, id: { in: levelIds } },
    });
    if (found !== new Set(levelIds).size) {
      throw new BadRequestException({
        code: 'TRAINING_RULE_UNKNOWN_LEVEL',
        message: 'One of the levels does not exist.',
        fieldErrors: { levelIds: ['Unknown level.'] },
      });
    }
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateTrainingRuleDto,
  ) {
    const before = await this.find(user, id);
    const roleKeys = dto.roleKeys ?? before.roleKeys;
    const levelIds = dto.levelIds ?? before.levelIds;
    if (!roleKeys.length && !levelIds.length) {
      throw new BadRequestException({
        code: 'TRAINING_RULE_NEEDS_AUDIENCE',
        message: 'Choose at least one role or level.',
      });
    }
    await this.assertLevels(user.tenantId, levelIds);
    if (dto.onlyJoinersFrom && !isRealDay(dto.onlyJoinersFrom)) {
      throw new BadRequestException({
        code: 'TRAINING_INVALID_DATE',
        message: 'The joiner date is not a calendar date.',
        fieldErrors: { onlyJoinersFrom: ['Not a calendar date.'] },
      });
    }
    const countsAsWorkTime = dto.countsAsWorkTime ?? before.countsAsWorkTime;
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.trainingAssignmentRule.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          roleKeys,
          levelIds,
          ...(dto.onlyJoinersFrom !== undefined
            ? { onlyJoinersFrom: toDateColumn(dto.onlyJoinersFrom) }
            : {}),
          ...(dto.dueInDays !== undefined ? { dueInDays: dto.dueInDays } : {}),
          ...(dto.isMandatory !== undefined
            ? { isMandatory: dto.isMandatory }
            : {}),
          countsAsWorkTime,
          requiresApproval:
            (dto.requiresApproval ?? before.requiresApproval) ||
            countsAsWorkTime,
          updatedById: user.userId,
        },
        select: RULE_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.UPDATED,
          entityType: 'TrainingAssignmentRule',
          entityId: id,
          beforeSnapshot: present(before),
          afterSnapshot: present(updated),
        },
        tx,
      );
      return present(updated);
    });
  }

  archive(user: AuthenticatedUser, id: string) {
    return this.setActive(user, id, false);
  }

  restore(user: AuthenticatedUser, id: string) {
    return this.setActive(user, id, true);
  }

  private async setActive(
    user: AuthenticatedUser,
    id: string,
    active: boolean,
  ) {
    const before = await this.find(user, id);
    if (before.isActive === active) return present(before);
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.trainingAssignmentRule.update({
        where: { id },
        data: { isActive: active, updatedById: user.userId },
        select: RULE_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: active ? AUDIT.RESTORED : AUDIT.ARCHIVED,
          entityType: 'TrainingAssignmentRule',
          entityId: id,
          beforeSnapshot: { isActive: before.isActive },
          afterSnapshot: { isActive: active },
        },
        tx,
      );
      return present(updated);
    });
  }
}
