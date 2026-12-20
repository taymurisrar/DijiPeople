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
  CreateTrainingCourseDto,
  ListTrainingCoursesDto,
  TrainingContentItemDto,
  UpdateTrainingCourseDto,
  UpdateTrainingDraftDto,
} from './dto/training-courses.dto';
import {
  audienceMatches,
  audienceWhere,
  courseKey,
  isSafeHttpsUrl,
  type AudienceProfile,
} from './training-audience';
import { SkillsService } from './skills.service';

/*
 * DP-MASTER WP-12.S3. The training catalogue: courses, immutable versions and content
 * references. A course is archived, never deleted. A published version is never edited: a
 * change is a new draft that becomes the version new assignments take, while an assignment
 * already pinned to an older version keeps it (S4 pins by versionId). Files are references to
 * the documents module and video or external material is an https link, so there is no paid
 * LMS and no second file store.
 *
 * training.manage sees everything. Everyone else with training.read sees only the current
 * published version of a non-archived course whose audience includes them; any other course
 * answers exactly as a missing one does, so a hidden course leaks neither by id nor by search.
 */
const AUDIT = {
  CREATED: 'TRAINING_COURSE_CREATED',
  UPDATED: 'TRAINING_COURSE_UPDATED',
  DRAFT_CREATED: 'TRAINING_VERSION_CREATED',
  DRAFT_UPDATED: 'TRAINING_VERSION_UPDATED',
  PUBLISHED: 'TRAINING_VERSION_PUBLISHED',
  ARCHIVED: 'TRAINING_COURSE_ARCHIVED',
  RESTORED: 'TRAINING_COURSE_RESTORED',
} as const;

export const TRAINING_MANAGE_KEY = 'training.manage';
export const canManageTraining = (user: AuthenticatedUser) =>
  user.permissionKeys.includes(TRAINING_MANAGE_KEY);

const VERSION_SELECT = {
  id: true,
  courseId: true,
  versionNumber: true,
  status: true,
  title: true,
  summary: true,
  durationMinutes: true,
  audienceRoleKeys: true,
  audienceLevelIds: true,
  audienceTeamIds: true,
  audienceLocationIds: true,
  publishedAt: true,
  content: {
    select: {
      id: true,
      position: true,
      kind: true,
      title: true,
      documentId: true,
      url: true,
      document: { select: { title: true, originalFileName: true } },
    },
    orderBy: { position: 'asc' as const },
  },
  skillOutcomes: {
    select: {
      skillId: true,
      targetRank: true,
      definition: { select: { name: true } },
    },
    orderBy: { skillId: 'asc' as const },
  },
} satisfies Prisma.TrainingCourseVersionSelect;
type VersionRow = Prisma.TrainingCourseVersionGetPayload<{
  select: typeof VERSION_SELECT;
}>;

const COURSE_SELECT = {
  id: true,
  key: true,
  category: true,
  isArchived: true,
  archivedAt: true,
  publishedVersionId: true,
  createdAt: true,
  versions: {
    select: { id: true, versionNumber: true, status: true, title: true },
    orderBy: { versionNumber: 'desc' as const },
  },
} satisfies Prisma.TrainingCourseSelect;
type CourseRow = Prisma.TrainingCourseGetPayload<{
  select: typeof COURSE_SELECT;
}>;

function presentVersion(v: VersionRow, includeAudience: boolean) {
  return {
    id: v.id,
    versionNumber: v.versionNumber,
    status: v.status,
    title: v.title,
    summary: v.summary,
    durationMinutes: v.durationMinutes,
    publishedAt: v.publishedAt ? v.publishedAt.toISOString() : null,
    ...(includeAudience
      ? {
          audience: {
            roleKeys: v.audienceRoleKeys,
            levelIds: v.audienceLevelIds,
            teamIds: v.audienceTeamIds,
            locationIds: v.audienceLocationIds,
          },
        }
      : {}),
    content: v.content.map((c) => ({
      id: c.id,
      position: c.position,
      kind: c.kind,
      title: c.title,
      documentId: c.documentId,
      documentName: c.document?.title ?? c.document?.originalFileName ?? null,
      url: c.url,
    })),
    skillOutcomes: v.skillOutcomes.map((s) => ({
      skillId: s.skillId,
      skillName: s.definition.name,
      targetRank: s.targetRank,
    })),
  };
}

function presentCourse(c: CourseRow) {
  const published = c.versions.find((v) => v.id === c.publishedVersionId);
  const latest = c.versions[0];
  return {
    id: c.id,
    key: c.key,
    category: c.category,
    isArchived: c.isArchived,
    publishedVersion: published
      ? {
          id: published.id,
          versionNumber: published.versionNumber,
          title: published.title,
        }
      : null,
    latestVersion: latest
      ? {
          id: latest.id,
          versionNumber: latest.versionNumber,
          status: latest.status,
          title: latest.title,
        }
      : null,
    versionCount: c.versions.length,
  };
}

function fieldProblem(code: string, message: string, field: string): never {
  throw new BadRequestException({
    code,
    message,
    fieldErrors: [{ field, message }],
  });
}

const NOT_FOUND = () => new NotFoundException('Course not found.');

@Injectable()
export class TrainingCoursesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly skills: SkillsService,
  ) {}

  /** Who the caller is, for audience matching: their role keys, level, teams and site. */
  async profileOf(user: AuthenticatedUser): Promise<AudienceProfile> {
    const employee = await this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, userId: user.userId },
      select: { teamId: true, employeeLevelId: true, locationId: true },
    });
    const teamIds = new Set<string>(user.accessContext?.teamIds ?? []);
    if (employee?.teamId) teamIds.add(employee.teamId);
    return {
      roleKeys: user.roleKeys,
      levelId: employee?.employeeLevelId ?? null,
      teamIds: [...teamIds],
      locationId: employee?.locationId ?? null,
    };
  }

  async list(user: AuthenticatedUser, query: ListTrainingCoursesDto) {
    const manage = canManageTraining(user);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const q = query.q?.trim();
    const where: Prisma.TrainingCourseWhereInput = manage
      ? {
          tenantId: user.tenantId,
          ...(query.includeArchived ? {} : { isArchived: false }),
          ...(query.category ? { category: query.category } : {}),
          ...(q
            ? {
                OR: [
                  { key: { contains: q, mode: 'insensitive' } },
                  {
                    versions: {
                      some: { title: { contains: q, mode: 'insensitive' } },
                    },
                  },
                ],
              }
            : {}),
        }
      : {
          tenantId: user.tenantId,
          isArchived: false,
          ...(query.category ? { category: query.category } : {}),
          publishedVersion: {
            is: {
              AND: [
                audienceWhere(await this.profileOf(user)),
                ...(q
                  ? [{ title: { contains: q, mode: 'insensitive' as const } }]
                  : []),
              ],
            },
          },
        };
    const [total, rows] = await Promise.all([
      this.prisma.trainingCourse.count({ where }),
      this.prisma.trainingCourse.findMany({
        where,
        select: COURSE_SELECT,
        orderBy: [{ key: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      courses: rows.map(presentCourse),
      page,
      pageSize,
      total,
      canManage: manage,
    };
  }

  async get(user: AuthenticatedUser, id: string) {
    const manage = canManageTraining(user);
    const course = await this.prisma.trainingCourse.findFirst({
      where: { id, tenantId: user.tenantId },
      select: COURSE_SELECT,
    });
    if (!course) throw NOT_FOUND();
    if (manage) {
      const versions = await this.prisma.trainingCourseVersion.findMany({
        where: { courseId: id, tenantId: user.tenantId },
        select: VERSION_SELECT,
        orderBy: { versionNumber: 'desc' },
      });
      return {
        course: presentCourse(course),
        versions: versions.map((v) => presentVersion(v, true)),
        canManage: true,
      };
    }
    // Everyone else: the current published version, and only for their audience.
    if (course.isArchived || !course.publishedVersionId) throw NOT_FOUND();
    const version = await this.prisma.trainingCourseVersion.findFirst({
      where: { id: course.publishedVersionId, tenantId: user.tenantId },
      select: VERSION_SELECT,
    });
    if (!version) throw NOT_FOUND();
    const profile = await this.profileOf(user);
    if (
      !audienceMatches(
        {
          roleKeys: version.audienceRoleKeys,
          levelIds: version.audienceLevelIds,
          teamIds: version.audienceTeamIds,
          locationIds: version.audienceLocationIds,
        },
        profile,
      )
    ) {
      throw NOT_FOUND();
    }
    return {
      course: presentCourse(course),
      versions: [presentVersion(version, false)],
      canManage: false,
    };
  }

  async create(user: AuthenticatedUser, dto: CreateTrainingCourseDto) {
    const key = courseKey(dto.title);
    if (!key) {
      fieldProblem(
        'TRAINING_TITLE_INVALID',
        'The course title needs letters or digits.',
        'title',
      );
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const course = await tx.trainingCourse.create({
          data: {
            tenantId: user.tenantId,
            key,
            category: dto.category || null,
            createdById: user.userId,
            updatedById: user.userId,
          },
          select: { id: true },
        });
        const version = await tx.trainingCourseVersion.create({
          data: {
            tenantId: user.tenantId,
            courseId: course.id,
            versionNumber: 1,
            title: dto.title,
            createdById: user.userId,
            updatedById: user.userId,
          },
          select: { id: true },
        });
        await this.writeDraft(tx, user, version.id, dto);
        const after = await this.snapshot(tx, user.tenantId, course.id);
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.CREATED,
            entityType: 'TrainingCourse',
            entityId: course.id,
            beforeSnapshot: null,
            afterSnapshot: after,
          },
          tx,
        );
        return { id: course.id, versionId: version.id };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'TRAINING_COURSE_DUPLICATE',
          message: 'The catalogue already has a course with that title.',
          fieldErrors: [
            { field: 'title', message: 'A course with that title exists.' },
          ],
        });
      }
      throw error;
    }
  }

  async updateCourse(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateTrainingCourseDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.snapshot(tx, user.tenantId, id);
      if (!before) throw NOT_FOUND();
      await tx.trainingCourse.updateMany({
        where: { id, tenantId: user.tenantId },
        data: {
          ...(dto.category !== undefined
            ? { category: dto.category || null }
            : {}),
          updatedById: user.userId,
        },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.UPDATED,
          entityType: 'TrainingCourse',
          entityId: id,
          beforeSnapshot: before,
          afterSnapshot: await this.snapshot(tx, user.tenantId, id),
        },
        tx,
      );
      return { id };
    });
  }

  /** A new draft copied from the newest version; one open draft per course. */
  async newVersion(user: AuthenticatedUser, courseId: string) {
    return this.prisma.$transaction(async (tx) => {
      const course = await tx.trainingCourse.findFirst({
        where: { id: courseId, tenantId: user.tenantId },
        select: { id: true, isArchived: true },
      });
      if (!course) throw NOT_FOUND();
      if (course.isArchived) {
        throw new ConflictException({
          code: 'TRAINING_COURSE_ARCHIVED',
          message: 'An archived course cannot be revised. Restore it first.',
        });
      }
      const versions = await tx.trainingCourseVersion.findMany({
        where: { courseId, tenantId: user.tenantId },
        select: VERSION_SELECT,
        orderBy: { versionNumber: 'desc' },
      });
      if (versions.some((v) => v.status === 'DRAFT')) {
        throw new ConflictException({
          code: 'TRAINING_DRAFT_EXISTS',
          message: 'The course already has a draft. Edit or publish it first.',
        });
      }
      const latest = versions[0];
      const before = await this.snapshot(tx, user.tenantId, courseId);
      const created = await tx.trainingCourseVersion.create({
        data: {
          tenantId: user.tenantId,
          courseId,
          versionNumber: latest.versionNumber + 1,
          title: latest.title,
          summary: latest.summary,
          durationMinutes: latest.durationMinutes,
          audienceRoleKeys: latest.audienceRoleKeys,
          audienceLevelIds: latest.audienceLevelIds,
          audienceTeamIds: latest.audienceTeamIds,
          audienceLocationIds: latest.audienceLocationIds,
          createdById: user.userId,
          updatedById: user.userId,
          content: {
            create: latest.content.map((c) => ({
              tenantId: user.tenantId,
              position: c.position,
              kind: c.kind,
              title: c.title,
              documentId: c.documentId,
              url: c.url,
            })),
          },
          skillOutcomes: {
            create: latest.skillOutcomes.map((s) => ({
              tenantId: user.tenantId,
              skillId: s.skillId,
              targetRank: s.targetRank,
            })),
          },
        },
        select: { id: true },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.DRAFT_CREATED,
          entityType: 'TrainingCourse',
          entityId: courseId,
          beforeSnapshot: before,
          afterSnapshot: await this.snapshot(tx, user.tenantId, courseId),
        },
        tx,
      );
      return { id: courseId, versionId: created.id };
    });
  }

  async updateDraft(
    user: AuthenticatedUser,
    courseId: string,
    versionId: string,
    dto: UpdateTrainingDraftDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const version = await tx.trainingCourseVersion.findFirst({
        where: { id: versionId, courseId, tenantId: user.tenantId },
        select: { id: true, status: true },
      });
      if (!version) throw NOT_FOUND();
      if (version.status !== 'DRAFT') this.immutable();
      const before = await this.snapshot(tx, user.tenantId, courseId);
      await this.writeDraft(tx, user, versionId, dto);
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.DRAFT_UPDATED,
          entityType: 'TrainingCourse',
          entityId: courseId,
          beforeSnapshot: before,
          afterSnapshot: await this.snapshot(tx, user.tenantId, courseId),
        },
        tx,
      );
      return { id: courseId, versionId };
    });
  }

  async publish(user: AuthenticatedUser, courseId: string, versionId: string) {
    return this.prisma.$transaction(async (tx) => {
      const course = await tx.trainingCourse.findFirst({
        where: { id: courseId, tenantId: user.tenantId },
        select: { id: true, isArchived: true },
      });
      if (!course) throw NOT_FOUND();
      if (course.isArchived) {
        throw new ConflictException({
          code: 'TRAINING_COURSE_ARCHIVED',
          message: 'An archived course cannot be published. Restore it first.',
        });
      }
      const version = await tx.trainingCourseVersion.findFirst({
        where: { id: versionId, courseId, tenantId: user.tenantId },
        select: VERSION_SELECT,
      });
      if (!version) throw NOT_FOUND();
      if (version.status !== 'DRAFT') this.immutable();
      if (version.content.length === 0) {
        throw new BadRequestException({
          code: 'TRAINING_CONTENT_REQUIRED',
          message: 'A course needs at least one content item to be published.',
          fieldErrors: [
            { field: 'content', message: 'Add at least one content item.' },
          ],
        });
      }
      // A referenced document may have been archived since it was added.
      const documentIds = version.content
        .map((c) => c.documentId)
        .filter((d): d is string => !!d);
      if (documentIds.length) {
        const live = await tx.document.count({
          where: {
            id: { in: documentIds },
            tenantId: user.tenantId,
            isArchived: false,
          },
        });
        if (live !== new Set(documentIds).size) {
          throw new BadRequestException({
            code: 'TRAINING_DOCUMENT_UNAVAILABLE',
            message: 'A referenced document is archived or no longer exists.',
            fieldErrors: [
              {
                field: 'content',
                message: 'Replace the unavailable document.',
              },
            ],
          });
        }
      }
      const before = await this.snapshot(tx, user.tenantId, courseId);
      await tx.trainingCourseVersion.updateMany({
        where: { id: versionId, tenantId: user.tenantId, status: 'DRAFT' },
        data: {
          status: 'PUBLISHED',
          publishedAt: new Date(),
          publishedById: user.userId,
          updatedById: user.userId,
        },
      });
      await tx.trainingCourse.updateMany({
        where: { id: courseId, tenantId: user.tenantId },
        data: { publishedVersionId: versionId, updatedById: user.userId },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.PUBLISHED,
          entityType: 'TrainingCourse',
          entityId: courseId,
          beforeSnapshot: before,
          afterSnapshot: await this.snapshot(tx, user.tenantId, courseId),
        },
        tx,
      );
      return { id: courseId, versionId };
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
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.trainingCourse.findFirst({
        where: { id, tenantId: user.tenantId },
        select: { isArchived: true },
      });
      if (!row) throw NOT_FOUND();
      if (row.isArchived === archived) {
        throw new ConflictException({
          code: archived
            ? 'TRAINING_COURSE_ALREADY_ARCHIVED'
            : 'TRAINING_COURSE_NOT_ARCHIVED',
          message: archived
            ? 'The course is already archived.'
            : 'The course is not archived.',
        });
      }
      const before = await this.snapshot(tx, user.tenantId, id);
      await tx.trainingCourse.updateMany({
        where: { id, tenantId: user.tenantId },
        data: {
          isArchived: archived,
          archivedAt: archived ? new Date() : null,
          updatedById: user.userId,
        },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: archived ? AUDIT.ARCHIVED : AUDIT.RESTORED,
          entityType: 'TrainingCourse',
          entityId: id,
          beforeSnapshot: before,
          afterSnapshot: await this.snapshot(tx, user.tenantId, id),
        },
        tx,
      );
      return { id };
    });
  }

  private immutable(): never {
    throw new ConflictException({
      code: 'TRAINING_VERSION_IMMUTABLE',
      message:
        'A published version cannot be changed. Create a new version instead.',
    });
  }

  private async snapshot(
    tx: Prisma.TransactionClient,
    tenantId: string,
    courseId: string,
  ) {
    const course = await tx.trainingCourse.findFirst({
      where: { id: courseId, tenantId },
      select: COURSE_SELECT,
    });
    return course ? presentCourse(course) : null;
  }

  /** Validates and writes the editable fields of one draft; replaces lists when sent. */
  private async writeDraft(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    versionId: string,
    dto: UpdateTrainingDraftDto,
  ) {
    const tenantId = user.tenantId;
    const data: Prisma.TrainingCourseVersionUpdateManyMutationInput = {
      updatedById: user.userId,
    };
    if (dto.title !== undefined) data.title = dto.title;
    if (dto.summary !== undefined) data.summary = dto.summary || null;
    if (dto.durationMinutes !== undefined) {
      data.durationMinutes = dto.durationMinutes;
    }
    if (dto.audience) {
      const roleKeys = [...new Set(dto.audience.roleKeys ?? [])];
      const levelIds = [...new Set(dto.audience.levelIds ?? [])];
      const teamIds = [...new Set(dto.audience.teamIds ?? [])];
      const locationIds = [...new Set(dto.audience.locationIds ?? [])];
      await this.assertAll(
        roleKeys.length
          ? tx.role.count({ where: { tenantId, key: { in: roleKeys } } })
          : 0,
        roleKeys.length,
        'audience.roleKeys',
        'A role in the audience does not exist.',
      );
      await this.assertAll(
        levelIds.length
          ? tx.employeeLevel.count({
              where: { tenantId, id: { in: levelIds } },
            })
          : 0,
        levelIds.length,
        'audience.levelIds',
        'A level in the audience does not exist.',
      );
      await this.assertAll(
        teamIds.length
          ? tx.team.count({ where: { tenantId, id: { in: teamIds } } })
          : 0,
        teamIds.length,
        'audience.teamIds',
        'A team in the audience does not exist.',
      );
      await this.assertAll(
        locationIds.length
          ? tx.location.count({ where: { tenantId, id: { in: locationIds } } })
          : 0,
        locationIds.length,
        'audience.locationIds',
        'A site in the audience does not exist.',
      );
      data.audienceRoleKeys = roleKeys;
      data.audienceLevelIds = levelIds;
      data.audienceTeamIds = teamIds;
      data.audienceLocationIds = locationIds;
    }
    await tx.trainingCourseVersion.updateMany({
      where: { id: versionId, tenantId },
      data,
    });

    if (dto.content) {
      await this.assertContent(tx, tenantId, dto.content);
      await tx.trainingContentItem.deleteMany({
        where: { versionId, tenantId },
      });
      if (dto.content.length) {
        await tx.trainingContentItem.createMany({
          data: dto.content.map((c, i) => ({
            tenantId,
            versionId,
            position: i + 1,
            kind: c.kind,
            title: c.title,
            documentId: c.kind === 'DOCUMENT' ? (c.documentId ?? null) : null,
            url: c.kind === 'DOCUMENT' ? null : (c.url ?? null),
          })),
        });
      }
    }

    if (dto.skillOutcomes) {
      const ids = dto.skillOutcomes.map((s) => s.skillId);
      if (new Set(ids).size !== ids.length) {
        fieldProblem(
          'TRAINING_SKILL_DUPLICATE',
          'A skill can be listed once.',
          'skillOutcomes',
        );
      }
      const scale = await this.skills.scaleFor(tenantId, tx);
      const defs = ids.length
        ? await tx.skillDefinition.findMany({
            where: { tenantId, id: { in: ids }, isArchived: false },
            select: { id: true },
          })
        : [];
      if (defs.length !== ids.length) {
        fieldProblem(
          'TRAINING_SKILL_UNKNOWN',
          'A skill does not exist or is archived.',
          'skillOutcomes',
        );
      }
      if (dto.skillOutcomes.some((s) => s.targetRank > scale.length)) {
        fieldProblem(
          'TRAINING_SKILL_LEVEL_INVALID',
          'A target level is outside the proficiency scale.',
          'skillOutcomes',
        );
      }
      await tx.trainingVersionSkill.deleteMany({
        where: { versionId, tenantId },
      });
      if (dto.skillOutcomes.length) {
        await tx.trainingVersionSkill.createMany({
          data: dto.skillOutcomes.map((s) => ({
            tenantId,
            versionId,
            skillId: s.skillId,
            targetRank: s.targetRank,
          })),
        });
      }
    }
  }

  private async assertAll(
    found: number | Promise<number>,
    wanted: number,
    field: string,
    message: string,
  ) {
    if ((await found) !== wanted) {
      fieldProblem('TRAINING_AUDIENCE_INVALID', message, field);
    }
  }

  private async assertContent(
    tx: Prisma.TransactionClient,
    tenantId: string,
    items: TrainingContentItemDto[],
  ) {
    const docIds: string[] = [];
    items.forEach((c, i) => {
      const field = `content.${i}`;
      if (c.kind === 'DOCUMENT') {
        if (!c.documentId || c.url) {
          fieldProblem(
            'TRAINING_CONTENT_INVALID',
            'A document item needs a document and no link.',
            field,
          );
        }
        docIds.push(c.documentId);
      } else if (!c.url || c.documentId || !isSafeHttpsUrl(c.url)) {
        fieldProblem(
          'TRAINING_CONTENT_INVALID',
          'A link item needs a plain https address and no document.',
          field,
        );
      }
    });
    if (docIds.length) {
      const unique = [...new Set(docIds)];
      const live = await tx.document.count({
        where: { tenantId, id: { in: unique }, isArchived: false },
      });
      if (live !== unique.length) {
        fieldProblem(
          'TRAINING_DOCUMENT_UNAVAILABLE',
          'A referenced document does not exist or is archived.',
          'content',
        );
      }
    }
  }
}
